import type { RetrievalMode } from "@ai-tutor/shared";
import type { DbPool } from "../../db/pool.js";
import type { ConversationRecord, ConversationWithMeta } from "../types.js";
import { toIso } from "./mappers.js";

interface ConversationRow {
  id: string;
  user_id: string;
  course_id: string | null;
  title: string;
  retrieval_mode: RetrievalMode;
  summary: string | null;
  summary_upto: number;
  created_at: Date | string;
  updated_at: Date | string;
  last_message_at: Date | string | null;
}

interface ConversationMetaRow extends ConversationRow {
  message_count: string;
  preview: string | null;
}

const mapConversation = (row: ConversationRow): ConversationRecord => ({
  id: row.id,
  userId: row.user_id,
  courseId: row.course_id,
  title: row.title,
  retrievalMode: row.retrieval_mode,
  summary: row.summary,
  summaryUpto: row.summary_upto,
  createdAt: toIso(row.created_at)!,
  updatedAt: toIso(row.updated_at)!,
  lastMessageAt: toIso(row.last_message_at),
});

const mapConversationWithMeta = (row: ConversationMetaRow): ConversationWithMeta => ({
  ...mapConversation(row),
  messageCount: Number(row.message_count),
  preview: row.preview ?? "",
});

export class ConversationRepository {
  constructor(private readonly pool: DbPool) {}

  async create(input: {
    userId: string;
    courseId: string | null;
    retrievalMode: RetrievalMode;
    title: string;
  }): Promise<ConversationRecord> {
    const result = await this.pool.query<ConversationRow>(
      `INSERT INTO conversations (user_id, course_id, retrieval_mode, title)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [input.userId, input.courseId, input.retrievalMode, input.title],
    );
    return mapConversation(result.rows[0]);
  }

  async findById(id: string): Promise<ConversationRecord | null> {
    const result = await this.pool.query<ConversationRow>("SELECT * FROM conversations WHERE id = $1", [id]);
    return result.rows[0] ? mapConversation(result.rows[0]) : null;
  }

  async listByUser(userId: string, limit = 100): Promise<ConversationWithMeta[]> {
    const result = await this.pool.query<ConversationMetaRow>(
      `SELECT c.*,
              (SELECT count(*)::text FROM messages m WHERE m.conversation_id = c.id) AS message_count,
              (SELECT left(m.content, 160) FROM messages m
                WHERE m.conversation_id = c.id AND m.role = 'user'
                ORDER BY m.created_at ASC, m.id ASC LIMIT 1) AS preview
       FROM conversations c
       WHERE c.user_id = $1
       ORDER BY COALESCE(c.last_message_at, c.updated_at) DESC
       LIMIT $2`,
      [userId, limit],
    );
    return result.rows.map(mapConversationWithMeta);
  }

  async update(
    id: string,
    fields: { title?: string; retrievalMode?: RetrievalMode; courseId?: string | null },
  ): Promise<ConversationRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.title !== undefined) {
      params.push(fields.title);
      sets.push(`title = $${params.length}`);
    }
    if (fields.retrievalMode !== undefined) {
      params.push(fields.retrievalMode);
      sets.push(`retrieval_mode = $${params.length}`);
    }
    if (fields.courseId !== undefined) {
      params.push(fields.courseId);
      sets.push(`course_id = $${params.length}`);
    }
    if (sets.length === 0) return this.findById(id);
    params.push(id);
    await this.pool.query(
      `UPDATE conversations SET ${sets.join(", ")}, updated_at = now() WHERE id = $${params.length}`,
      params,
    );
    return this.findById(id);
  }

  async touchLastMessage(id: string): Promise<void> {
    await this.pool.query(
      "UPDATE conversations SET last_message_at = now(), updated_at = now() WHERE id = $1",
      [id],
    );
  }

  async updateSummary(id: string, summary: string, summaryUpto: number): Promise<void> {
    await this.pool.query(
      "UPDATE conversations SET summary = $2, summary_upto = $3, updated_at = now() WHERE id = $1",
      [id, summary, summaryUpto],
    );
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM conversations WHERE id = $1", [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
