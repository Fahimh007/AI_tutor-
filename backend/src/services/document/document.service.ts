import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  DocumentListQuery,
  DocumentListResponse,
  DocumentRecordDto,
  DocumentUploadResponse,
  UpdateDocumentInput,
  UploadDocumentInput,
} from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { conflict, forbidden, notFound } from "../../utils/errors.js";
import { sanitizeOriginalFilename, validateUploadFile } from "../../utils/files.js";
import { sha256 } from "../../utils/text.js";
import type { Logger } from "../../utils/logger.js";
import type { DocumentRepository } from "../../repositories/postgres/document.repository.js";
import type { IngestionJobRepository } from "../../repositories/postgres/ingestion-job.repository.js";
import type { DocumentRecord, UserRecord } from "../../repositories/types.js";
import type { ChromaService } from "../rag/chroma.service.js";
import type { CourseService } from "../course/course.service.js";
import type { KnowledgeAccess } from "../rag/retrieval-policy.js";

export interface UploadedFileInput {
  buffer: Buffer;
  originalname: string;
  size: number;
}

export function toDocumentDto(record: DocumentRecord): DocumentRecordDto {
  return {
    id: record.id,
    title: record.title,
    originalFilename: record.originalFilename,
    mimeType: record.mimeType,
    extension: record.extension,
    fileSize: record.fileSize,
    scope: record.scope,
    courseId: record.courseId,
    courseTitle: record.courseTitle,
    ownerId: record.ownerId,
    uploadedBy: record.uploadedBy,
    uploaderName: record.uploaderName,
    classId: record.classId,
    subject: record.subject,
    topic: record.topic,
    sourceType: record.sourceType,
    status: record.status,
    errorMessage: record.errorMessage,
    chunkCount: record.chunkCount,
    pageCount: record.pageCount,
    embeddingProvider: record.embeddingProvider,
    embeddingModel: record.embeddingModel,
    embeddingDimension: record.embeddingDimension,
    indexedAt: record.indexedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export class DocumentService {
  constructor(
    private readonly config: Pick<AppConfig, "uploadDirAbs" | "MAX_UPLOAD_SIZE_MB" | "ALLOW_STUDENT_COURSE_UPLOADS" | "RETAIN_SOURCE_FILES" | "INGESTION_MAX_ATTEMPTS">,
    private readonly documents: DocumentRepository,
    private readonly jobs: IngestionJobRepository,
    private readonly courses: CourseService,
    private readonly chroma: ChromaService,
    private readonly logger?: Logger,
    private readonly onQueued?: () => void,
    private readonly onVectorsChanged?: () => void,
  ) {}

  private async canView(user: UserRecord, doc: DocumentRecord, access?: KnowledgeAccess): Promise<boolean> {
    if (user.role === "admin") return true;
    if (doc.scope === "global") return true;
    if (doc.scope === "personal") return doc.ownerId === user.id;
    if (!doc.courseId) return false;
    const resolved = access ?? (await this.courses.getKnowledgeAccess(user));
    return resolved.accessibleCourseIds.includes(doc.courseId);
  }

  private async canManage(user: UserRecord, doc: DocumentRecord): Promise<boolean> {
    if (user.role === "admin") return true;
    if (doc.ownerId === user.id) return true;
    if (doc.scope === "course" && doc.courseId) {
      return this.courses.canManageCourse(user, doc.courseId);
    }
    return false;
  }

  async upload(user: UserRecord, file: UploadedFileInput, input: UploadDocumentInput): Promise<DocumentUploadResponse> {
    if (!file || !file.buffer) throw notFound("No file was provided.");
    const maxBytes = this.config.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
    const validated = await validateUploadFile(file.buffer, file.originalname, maxBytes);

    let courseContext: { title: string; subject: string } | null = null;
    if (input.scope === "global") {
      if (user.role !== "admin") throw forbidden("Only administrators can add documents to the global library.");
    } else if (input.scope === "course") {
      if (!input.courseId) throw forbidden("A course must be selected for course-scoped documents.");
      const course = await this.courses.assertCourseAccess(user, input.courseId);
      const isStaff = user.role === "admin" || course.role === "owner" || course.role === "teacher";
      if (!isStaff && !this.config.ALLOW_STUDENT_COURSE_UPLOADS) {
        throw forbidden("Students cannot upload to shared course materials on this server. Upload as personal instead.");
      }
      if (!isStaff && course.role !== "student") {
        throw forbidden("You do not have access to upload to this course.");
      }
      courseContext = { title: course.title, subject: course.subject };
    } else if (input.courseId) {
      // Personal document optionally linked to a course the user can access.
      const course = await this.courses.assertCourseAccess(user, input.courseId);
      courseContext = { title: course.title, subject: course.subject };
    }

    const storedFilename = `${randomUUID()}.${validated.extension}`;
    await fs.mkdir(this.config.uploadDirAbs, { recursive: true });
    const filePath = path.join(this.config.uploadDirAbs, storedFilename);
    await fs.writeFile(filePath, file.buffer, { mode: 0o600 });

    try {
      const title = (input.title?.trim() || validated.baseName || "Untitled document").slice(0, 200);
      const document = await this.documents.create({
        title,
        originalFilename: sanitizeOriginalFilename(file.originalname),
        storedFilename,
        mimeType: validated.mimeType,
        extension: validated.extension,
        fileSize: file.buffer.length,
        contentHash: sha256(file.buffer),
        scope: input.scope,
        courseId: input.courseId ?? null,
        ownerId: user.id,
        uploadedBy: user.id,
        classId: input.classId?.trim() ?? "",
        subject: (input.subject?.trim() || (input.scope === "course" || input.courseId ? courseContext?.subject : "") || "").slice(0, 120),
        topic: input.topic?.trim().slice(0, 160) ?? "",
        sourceType: input.sourceType ?? "other",
      });
      await this.jobs.enqueue(document.id, this.config.INGESTION_MAX_ATTEMPTS);
      this.onVectorsChanged?.();
      this.onQueued?.();
      this.logger?.info({ documentId: document.id, userId: user.id, scope: document.scope }, "Document uploaded and queued");
      return {
        document,
        message: "Upload received. The document is being processed for search.",
      };
    } catch (error) {
      await fs.unlink(filePath).catch(() => undefined);
      throw error;
    }
  }

  async list(user: UserRecord, query: DocumentListQuery): Promise<DocumentListResponse> {
    const access = await this.courses.getKnowledgeAccess(user);
    const result = await this.documents.listForUser(
      {
        scope: query.scope,
        courseId: query.courseId,
        status: query.status,
        q: query.q,
        limit: query.limit,
        offset: query.offset,
      },
      access,
    );
    return {
      items: result.items.map(toDocumentDto),
      total: result.total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async get(user: UserRecord, documentId: string): Promise<DocumentRecordDto> {
    const doc = await this.documents.findById(documentId);
    if (!doc) throw notFound("Document not found.");
    if (!(await this.canView(user, doc))) throw forbidden("You do not have access to this document.");
    return toDocumentDto(doc);
  }

  async delete(user: UserRecord, documentId: string): Promise<void> {
    const doc = await this.documents.findById(documentId);
    if (!doc) throw notFound("Document not found.");
    if (!(await this.canManage(user, doc))) throw forbidden("You are not allowed to delete this document.");
    // Remove vectors first: if Chroma is unavailable, keep the record so nothing is silently orphaned.
    if (doc.embeddingProvider || doc.indexedAt || doc.status === "ready") {
      await this.chroma.deleteByDocument(doc.id);
    }
    await this.documents.delete(doc.id);
    if (doc.storedFilename && !this.config.RETAIN_SOURCE_FILES) {
      await fs.unlink(path.join(this.config.uploadDirAbs, path.basename(doc.storedFilename))).catch(() => undefined);
    }
    this.onVectorsChanged?.();
    this.logger?.info({ documentId, userId: user.id }, "Document deleted");
  }

  async reindex(user: UserRecord, documentId: string): Promise<DocumentRecordDto> {
    const doc = await this.documents.findById(documentId);
    if (!doc) throw notFound("Document not found.");
    if (!(await this.canManage(user, doc))) throw forbidden("You are not allowed to reindex this document.");
    if (doc.status === "processing") {
      throw conflict("This document is already being processed. Wait for it to finish, then try again.");
    }
    await this.documents.markQueued(doc.id);
    await this.jobs.enqueue(doc.id, this.config.INGESTION_MAX_ATTEMPTS);
    this.onQueued?.();
    return toDocumentDto((await this.documents.findById(doc.id))!);
  }

  async updateMetadata(user: UserRecord, documentId: string, input: UpdateDocumentInput): Promise<DocumentRecordDto> {
    const doc = await this.documents.findById(documentId);
    if (!doc) throw notFound("Document not found.");
    if (!(await this.canManage(user, doc))) throw forbidden("You are not allowed to edit this document.");
    const updated = await this.documents.update(doc.id, {
      title: input.title,
      subject: input.subject,
      topic: input.topic,
      classId: input.classId,
      sourceType: input.sourceType,
    });
    if (!updated) throw notFound("Document not found.");
    const chromaPatch: Record<string, string> = {};
    if (input.title !== undefined) chromaPatch.documentName = updated.title;
    if (input.subject !== undefined) chromaPatch.subject = updated.subject;
    if (input.topic !== undefined) chromaPatch.topic = updated.topic;
    if (input.classId !== undefined) chromaPatch.classId = updated.classId;
    if (input.sourceType !== undefined) chromaPatch.sourceType = updated.sourceType;
    if (Object.keys(chromaPatch).length > 0 && (updated.embeddingProvider || updated.indexedAt)) {
      await this.chroma.updateDocumentMetadata(updated.id, chromaPatch);
    }
    this.onVectorsChanged?.();
    return toDocumentDto(updated);
  }
}
