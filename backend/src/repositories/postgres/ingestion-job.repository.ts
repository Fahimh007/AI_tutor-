import type { DbPool } from "../../db/pool.js";
import type { IngestionJobRecord } from "../types.js";

interface JobRow {
  id: string;
  document_id: string;
  status: IngestionJobRecord["status"];
  attempts: number;
  max_attempts: number;
}

const mapJob = (row: JobRow): IngestionJobRecord => ({
  id: row.id,
  documentId: row.document_id,
  status: row.status,
  attempts: row.attempts,
  maxAttempts: row.max_attempts,
});

export class IngestionJobRepository {
  constructor(private readonly pool: DbPool) {}

  /** Creates a fresh queued job for a document (replacing older jobs for the same document). */
  async enqueue(documentId: string, maxAttempts = 3): Promise<IngestionJobRecord> {
    await this.pool.query("DELETE FROM ingestion_jobs WHERE document_id = $1", [documentId]);
    const result = await this.pool.query<JobRow>(
      `INSERT INTO ingestion_jobs (document_id, max_attempts) VALUES ($1, $2)
       RETURNING id, document_id, status, attempts, max_attempts`,
      [documentId, maxAttempts],
    );
    return mapJob(result.rows[0]);
  }

  /** Atomically claims the oldest available job using FOR UPDATE SKIP LOCKED. */
  async claimNext(workerId: string): Promise<IngestionJobRecord | null> {
    const result = await this.pool.query<JobRow>(
      `WITH next AS (
         SELECT id FROM ingestion_jobs
         WHERE status = 'queued' AND available_at <= now()
         ORDER BY created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE ingestion_jobs j
       SET status = 'processing', attempts = j.attempts + 1, locked_at = now(), locked_by = $1, updated_at = now()
       FROM next WHERE j.id = next.id
       RETURNING j.id, j.document_id, j.status, j.attempts, j.max_attempts`,
      [workerId],
    );
    return result.rows[0] ? mapJob(result.rows[0]) : null;
  }

  async markReady(jobId: string): Promise<void> {
    await this.pool.query(
      "UPDATE ingestion_jobs SET status = 'ready', locked_at = NULL, locked_by = NULL, updated_at = now() WHERE id = $1",
      [jobId],
    );
  }

  /** Marks failed and re-queues with a delay while attempts remain. Returns true when re-queued. */
  async markFailedOrRetry(jobId: string, errorMessage: string, delayMs: number): Promise<boolean> {
    const result = await this.pool.query<{ status: string }>(
      `UPDATE ingestion_jobs
       SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
           available_at = CASE WHEN attempts >= max_attempts THEN available_at ELSE now() + ($3::int * interval '1 millisecond') END,
           locked_at = NULL, locked_by = NULL, error_message = $2, updated_at = now()
       WHERE id = $1
       RETURNING status`,
      [jobId, errorMessage.slice(0, 500), Math.max(0, Math.round(delayMs))],
    );
    return result.rows[0]?.status === "queued";
  }

  /** Marks a job permanently failed (non-retryable document errors). */
  async markFailed(jobId: string, errorMessage: string): Promise<void> {
    await this.pool.query(
      `UPDATE ingestion_jobs
       SET status = 'failed', locked_at = NULL, locked_by = NULL, error_message = $2, updated_at = now()
       WHERE id = $1`,
      [jobId, errorMessage.slice(0, 500)],
    );
  }

  /** Returns stale processing jobs to the queue (worker crashed mid-job). */
  async recoverStale(staleAfterMs: number): Promise<number> {
    const result = await this.pool.query(
      `UPDATE ingestion_jobs
       SET status = 'queued', locked_at = NULL, locked_by = NULL, available_at = now(), updated_at = now()
       WHERE status = 'processing' AND locked_at < now() - ($1::int * interval '1 millisecond')`,
      [staleAfterMs],
    );
    return result.rowCount ?? 0;
  }

  async countByStatus(): Promise<Record<string, number>> {
    const result = await this.pool.query<{ status: string; count: string }>(
      "SELECT status, count(*)::text AS count FROM ingestion_jobs GROUP BY status",
    );
    return Object.fromEntries(result.rows.map((row) => [row.status, Number(row.count)]));
  }
}
