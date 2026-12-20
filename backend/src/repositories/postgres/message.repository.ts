import type { MessageMetadata, MessageStatus, RetrievalMode, Source } from "@ai-tutor/shared";
import type { DbPool } from "../../db/pool.js";
import type { MessageRecord } from "../types.js";
import { toIso } from "./mappers.js";

interface MessageRow {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  client_message_id: string | null;
  retrieval_mode: RetrievalMode | null;
  course_id: string | null;
  sources: Source[] | string;
  metadata: MessageMetadata | string;
  created_at: Date | string;
}

const parseJson = <T>(value: T | string, fallback: T): T => {
  if (typeof value !== "string") return value ?? fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

const mapMessage = (row: MessageRow): MessageRecord => ({
  id: row.id,
  conversationId: row.conversation_id,
  role: row.role,
  content: row.content,
  status: row.status,
  clientMessageId: row.client_message_id,
  retrievalMode: row.retrieval_mode,
  courseId: row.course_id,
  sources: parseJson<Source[]>(row.sources, []),
  metadata: parseJson<MessageMetadata>(row.metadata, {}),
  createdAt: toIso(row.created_at)!,
});

export interface CreateMessageInput {
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  status?: MessageStatus;
  clientMessageId?: string | null;
  retrievalMode?: RetrievalMode | null;
  courseId?: string | null;
  sources?: Source[];
  metadata?: MessageMetadata;
}

export class MessageRepository {
  constructor(private readonly pool: DbPool) {}

  async create(input: CreateMessageInput): Promise<MessageRecord> {
    const result = await this.pool.query<MessageRow>(
      `INSERT INTO messages (conversation_id, role, content, status, client_message_id, retrieval_mode, course_id, sources, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb) RETURNING *`,
      [
        input.conversationId,
        input.role,
        input.content,
        input.status ?? "complete",
        input.clientMessageId ?? null,
        input.retrievalMode ?? null,
        input.courseId ?? null,
        JSON.stringify(input.sources ?? []),
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    return mapMessage(result.rows[0]);
  }

  async findById(id: string): Promise<MessageRecord | null> {
    const result = await this.pool.query<MessageRow>("SELECT * FROM messages WHERE id = $1", [id]);
    return result.rows[0] ? mapMessage(result.rows[0]) : null;
  }

  async findByClientMessageId(conversationId: string, clientMessageId: string): Promise<MessageRecord | null> {
    const result = await this.pool.query<MessageRow>(
      "SELECT * FROM messages WHERE conversation_id = $1 AND client_message_id = $2",
      [conversationId, clientMessageId],
    );
    return result.rows[0] ? mapMessage(result.rows[0]) : null;
  }

  async listByConversation(conversationId: string): Promise<MessageRecord[]> {
    const result = await this.pool.query<MessageRow>(
      "SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC, id ASC",
      [conversationId],
    );
    return result.rows.map(mapMessage);
  }

  /** Last `limit` messages, returned in chronological order. */
  async listRecent(conversationId: string, limit: number): Promise<MessageRecord[]> {
    const result = await this.pool.query<MessageRow>(
      `SELECT * FROM (
         SELECT * FROM messages WHERE conversation_id = $1
         ORDER BY created_at DESC, id DESC LIMIT $2
       ) recent ORDER BY created_at ASC, id ASC`,
      [conversationId, limit],
    );
    return result.rows.map(mapMessage);
  }

  async countByConversation(conversationId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM messages WHERE conversation_id = $1",
      [conversationId],
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async updateAssistant(
    id: string,
    fields: {
      content?: string;
      status?: MessageStatus;
      sources?: Source[];
      metadata?: MessageMetadata;
      retrievalMode?: RetrievalMode | null;
      courseId?: string | null;
    },
  ): Promise<MessageRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.content !== undefined) {
      params.push(fields.content);
      sets.push(`content = $${params.length}`);
    }
    if (fields.status !== undefined) {
      params.push(fields.status);
      sets.push(`status = $${params.length}`);
    }
    if (fields.sources !== undefined) {
      params.push(JSON.stringify(fields.sources));
      sets.push(`sources = $${params.length}::jsonb`);
    }
    if (fields.metadata !== undefined) {
      params.push(JSON.stringify(fields.metadata));
      sets.push(`metadata = $${params.length}::jsonb`);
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
    await this.pool.query(`UPDATE messages SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
    return this.findById(id);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM messages WHERE id = $1", [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
