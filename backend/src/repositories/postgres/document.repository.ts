import type { DocumentScope, DocumentStatus, SourceType } from "@ai-tutor/shared";
import type { DbPool } from "../../db/pool.js";
import type { DocumentListFilter, DocumentRecord } from "../types.js";
import { toIso } from "./mappers.js";

interface DocumentRow {
  id: string;
  title: string;
  original_filename: string;
  stored_filename: string | null;
  mime_type: string;
  extension: string;
  file_size: string | number;
  content_hash: string | null;
  scope: DocumentScope;
  course_id: string | null;
  course_title: string | null;
  owner_id: string;
  uploaded_by: string;
  uploader_name: string | null;
  class_id: string;
  subject: string;
  topic: string;
  source_type: SourceType;
  status: DocumentStatus;
  error_message: string | null;
  chunk_count: number;
  page_count: number;
  embedding_provider: string | null;
  embedding_model: string | null;
  embedding_dimension: number | null;
  indexed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export const mapDocument = (row: DocumentRow): DocumentRecord => ({
  id: row.id,
  title: row.title,
  originalFilename: row.original_filename,
  storedFilename: row.stored_filename,
  mimeType: row.mime_type,
  extension: row.extension,
  fileSize: Number(row.file_size),
  contentHash: row.content_hash,
  scope: row.scope,
  courseId: row.course_id,
  courseTitle: row.course_title,
  ownerId: row.owner_id,
  uploadedBy: row.uploaded_by,
  uploaderName: row.uploader_name,
  classId: row.class_id,
  subject: row.subject,
  topic: row.topic,
  sourceType: row.source_type,
  status: row.status,
  errorMessage: row.error_message,
  chunkCount: row.chunk_count,
  pageCount: row.page_count,
  embeddingProvider: row.embedding_provider,
  embeddingModel: row.embedding_model,
  embeddingDimension: row.embedding_dimension,
  indexedAt: toIso(row.indexed_at),
  createdAt: toIso(row.created_at)!,
  updatedAt: toIso(row.updated_at)!,
});

const DOCUMENT_SELECT = `
  SELECT d.*, c.title AS course_title, u.display_name AS uploader_name
  FROM documents d
  LEFT JOIN courses c ON c.id = d.course_id
  LEFT JOIN users u ON u.id = d.uploaded_by
`;

export interface DocumentAccessScope {
  userId: string;
  isAdmin: boolean;
  accessibleCourseIds: string[];
}

export interface CreateDocumentInput {
  title: string;
  originalFilename: string;
  storedFilename: string | null;
  mimeType: string;
  extension: string;
  fileSize: number;
  contentHash: string;
  scope: DocumentScope;
  courseId: string | null;
  ownerId: string;
  uploadedBy: string;
  classId: string;
  subject: string;
  topic: string;
  sourceType: SourceType;
}

export interface UpdateDocumentFields {
  title?: string;
  classId?: string;
  subject?: string;
  topic?: string;
  sourceType?: SourceType;
  storedFilename?: string | null;
  mimeType?: string;
  extension?: string;
  fileSize?: number;
  contentHash?: string;
  embeddingProvider?: string | null;
  embeddingModel?: string | null;
  embeddingDimension?: number | null;
}

export class DocumentRepository {
  constructor(private readonly pool: DbPool) {}

  async create(input: CreateDocumentInput): Promise<DocumentRecord> {
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO documents (
         title, original_filename, stored_filename, mime_type, extension, file_size, content_hash,
         scope, course_id, owner_id, uploaded_by, class_id, subject, topic, source_type
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        input.title,
        input.originalFilename,
        input.storedFilename,
        input.mimeType,
        input.extension,
        input.fileSize,
        input.contentHash,
        input.scope,
        input.courseId,
        input.ownerId,
        input.uploadedBy,
        input.classId,
        input.subject,
        input.topic,
        input.sourceType,
      ],
    );
    return (await this.findById(result.rows[0].id))!;
  }

  async findById(id: string): Promise<DocumentRecord | null> {
    const result = await this.pool.query<DocumentRow>(`${DOCUMENT_SELECT} WHERE d.id = $1`, [id]);
    return result.rows[0] ? mapDocument(result.rows[0]) : null;
  }

  async listForUser(
    filter: DocumentListFilter,
    access: DocumentAccessScope,
  ): Promise<{ items: DocumentRecord[]; total: number }> {
    const params: unknown[] = [];
    const add = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };
    const where: string[] = [];
    if (!access.isAdmin) {
      const conditions = [`d.scope = 'global'`, `(d.scope = 'personal' AND d.owner_id = ${add(access.userId)})`];
      if (access.accessibleCourseIds.length > 0) {
        conditions.push(
          `(d.scope = 'course' AND d.course_id IN (${access.accessibleCourseIds.map(add).join(", ")}))`,
        );
      }
      where.push(`(${conditions.join(" OR ")})`);
    }
    if (filter.scope) where.push(`d.scope = ${add(filter.scope)}`);
    if (filter.courseId) where.push(`d.course_id = ${add(filter.courseId)}`);
    if (filter.status) where.push(`d.status = ${add(filter.status)}`);
    if (filter.q) {
      const like = `%${filter.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      where.push(`(d.title ILIKE ${add(like)} OR d.original_filename ILIKE ${add(like)})`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const countResult = await this.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM documents d ${whereSql}`,
      params,
    );
    const limitPlaceholder = add(filter.limit);
    const offsetPlaceholder = add(filter.offset);
    const rows = await this.pool.query<DocumentRow>(
      `${DOCUMENT_SELECT} ${whereSql}
       ORDER BY d.created_at DESC
       LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      params,
    );
    return { items: rows.rows.map(mapDocument), total: Number(countResult.rows[0]?.count ?? 0) };
  }

  async listAccessibleReadyDocumentIds(access: DocumentAccessScope): Promise<string[]> {
    if (access.isAdmin) {
      const result = await this.pool.query<{ id: string }>(
        "SELECT id FROM documents WHERE status = 'ready'",
      );
      return result.rows.map((row) => row.id);
    }
    const params: unknown[] = [access.userId];
    let courseClause = "";
    if (access.accessibleCourseIds.length > 0) {
      courseClause = ` OR (scope = 'course' AND course_id = ANY($2::uuid[]))`;
      params.push(access.accessibleCourseIds);
    }
    const result = await this.pool.query<{ id: string }>(
      `SELECT id FROM documents
       WHERE status = 'ready'
         AND (scope = 'global' OR (scope = 'personal' AND owner_id = $1)${courseClause})`,
      params,
    );
    return result.rows.map((row) => row.id);
  }

  async update(id: string, fields: UpdateDocumentFields): Promise<DocumentRecord | null> {
    const columns: Record<keyof UpdateDocumentFields, string> = {
      title: "title",
      classId: "class_id",
      subject: "subject",
      topic: "topic",
      sourceType: "source_type",
      storedFilename: "stored_filename",
      mimeType: "mime_type",
      extension: "extension",
      fileSize: "file_size",
      contentHash: "content_hash",
      embeddingProvider: "embedding_provider",
      embeddingModel: "embedding_model",
      embeddingDimension: "embedding_dimension",
    };
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [key, column] of Object.entries(columns) as Array<[keyof UpdateDocumentFields, string]>) {
      const value = fields[key];
      if (value !== undefined) {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      }
    }
    if (sets.length === 0) return this.findById(id);
    params.push(id);
    await this.pool.query(
      `UPDATE documents SET ${sets.join(", ")}, updated_at = now() WHERE id = $${params.length}`,
      params,
    );
    return this.findById(id);
  }

  async markQueued(id: string): Promise<void> {
    await this.pool.query(
      "UPDATE documents SET status = 'queued', error_message = NULL, updated_at = now() WHERE id = $1",
      [id],
    );
  }

  async markProcessing(id: string): Promise<void> {
    await this.pool.query(
      "UPDATE documents SET status = 'processing', error_message = NULL, updated_at = now() WHERE id = $1",
      [id],
    );
  }

  async markReady(
    id: string,
    info: {
      chunkCount: number;
      pageCount: number;
      embeddingProvider: string;
      embeddingModel: string;
      embeddingDimension: number | null;
    },
  ): Promise<void> {
    await this.pool.query(
      `UPDATE documents
       SET status = 'ready', error_message = NULL, chunk_count = $2, page_count = $3,
           embedding_provider = $4, embedding_model = $5, embedding_dimension = $6,
           indexed_at = now(), updated_at = now()
       WHERE id = $1`,
      [id, info.chunkCount, info.pageCount, info.embeddingProvider, info.embeddingModel, info.embeddingDimension],
    );
  }

  async markFailed(id: string, errorMessage: string): Promise<void> {
    await this.pool.query(
      `UPDATE documents
       SET status = 'failed', error_message = $2, chunk_count = 0, updated_at = now()
       WHERE id = $1`,
      [id, errorMessage.slice(0, 500)],
    );
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM documents WHERE id = $1", [id]);
    return (result.rowCount ?? 0) > 0;
  }

  async getReadyStats(): Promise<{ readyDocuments: number; indexedChunks: number }> {
    const result = await this.pool.query<{ ready_documents: string; indexed_chunks: string | null }>(
      `SELECT count(*)::text AS ready_documents, COALESCE(sum(chunk_count), 0)::text AS indexed_chunks
       FROM documents WHERE status = 'ready'`,
    );
    return {
      readyDocuments: Number(result.rows[0]?.ready_documents ?? 0),
      indexedChunks: Number(result.rows[0]?.indexed_chunks ?? 0),
    };
  }
}
