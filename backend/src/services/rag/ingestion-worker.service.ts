import os from "node:os";
import { randomUUID } from "node:crypto";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import type { DocumentRepository } from "../../repositories/postgres/document.repository.js";
import type { IngestionJobRepository } from "../../repositories/postgres/ingestion-job.repository.js";
import type { DocumentIngestionService } from "./document-ingestion.service.js";

const STALE_JOB_MS = 10 * 60 * 1000;

function sanitizeError(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error && error.message) {
    // Avoid leaking stack traces, connection strings or provider payloads to end users.
    return error.message.replace(/postgres(ql)?:\/\/\S+/gi, "[database]").slice(0, 300);
  }
  return "Document processing failed.";
}

function isPermanentFailure(error: unknown): boolean {
  if (error instanceof AppError) {
    if (error.status === 409) return true; // embedding mismatch requires operator action
    if (error.status >= 400 && error.status < 500) return true; // parse/unsupported/too large
    return !error.retryable && error.status < 500;
  }
  return false;
}

/**
 * DB-backed ingestion worker. Jobs are claimed atomically (FOR UPDATE SKIP LOCKED), processed with
 * bounded concurrency, retried with exponential backoff and finally marked failed on exhaustion.
 * Can run in-process inside the API server or as a standalone process (`npm run worker`).
 */
export class IngestionWorker {
  private readonly workerId = `${os.hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;
  private readonly inFlight = new Set<Promise<void>>();
  private polling = false;
  private stopping = false;

  constructor(
    private readonly config: Pick<AppConfig, "INGESTION_CONCURRENCY" | "INGESTION_POLL_MS">,
    private readonly jobs: IngestionJobRepository,
    private readonly documents: DocumentRepository,
    private readonly ingestion: DocumentIngestionService,
    private readonly logger: Logger,
    private readonly onDocumentChange?: () => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.stopping = false;
    void this.jobs
      .recoverStale(STALE_JOB_MS)
      .then((count) => {
        if (count > 0) this.logger.warn({ count }, "Recovered stale ingestion jobs");
      })
      .catch((error) => this.logger.error({ err: error }, "Failed to recover stale ingestion jobs"));
    this.timer = setInterval(() => void this.poll(), this.config.INGESTION_POLL_MS);
    this.timer.unref?.();
    void this.poll();
    this.logger.info({ workerId: this.workerId, concurrency: this.config.INGESTION_CONCURRENCY }, "Ingestion worker started");
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.allSettled([...this.inFlight]);
  }

  /** Drains currently runnable work once. Exposed for tests and manual triggers. */
  async poll(): Promise<void> {
    if (this.polling || this.stopping) return;
    this.polling = true;
    try {
      while (!this.stopping && this.inFlight.size < this.config.INGESTION_CONCURRENCY) {
        const job = await this.jobs.claimNext(this.workerId);
        if (!job) break;
        const task = this.runJob(job.id, job.documentId).finally(() => {
          this.inFlight.delete(task);
        });
        this.inFlight.add(task);
      }
    } catch (error) {
      this.logger.error({ err: error }, "Ingestion worker poll failed");
    } finally {
      this.polling = false;
    }
  }

  private async runJob(jobId: string, documentId: string): Promise<void> {
    try {
      await this.ingestion.processDocument(documentId);
      await this.jobs.markReady(jobId);
      this.onDocumentChange?.();
    } catch (error) {
      const message = sanitizeError(error);
      this.logger.warn({ jobId, documentId, err: message }, "Document ingestion attempt failed");
      try {
        if (isPermanentFailure(error)) {
          await this.jobs.markFailed(jobId, message);
          await this.documents.markFailed(documentId, message);
        } else {
          const requeued = await this.jobs.markFailedOrRetry(jobId, message, 2_000);
          if (requeued) {
            await this.documents.markQueued(documentId);
          } else {
            await this.documents.markFailed(documentId, message);
          }
        }
      } catch (inner) {
        this.logger.error({ err: inner, jobId, documentId }, "Failed to record ingestion failure");
      }
    }
  }
}
