import { z } from "zod";

export const documentScopeSchema = z.enum(["global", "course", "personal"]);
export type DocumentScope = z.infer<typeof documentScopeSchema>;

export const documentStatusSchema = z.enum(["queued", "processing", "ready", "failed"]);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const sourceTypeSchema = z.enum([
  "textbook",
  "lecture_notes",
  "handout",
  "research_paper",
  "other",
]);
export type SourceType = z.infer<typeof sourceTypeSchema>;

export const ALLOWED_UPLOAD_EXTENSIONS = ["pdf", "txt", "md", "markdown", "docx", "html", "htm"] as const;
export type AllowedUploadExtension = (typeof ALLOWED_UPLOAD_EXTENSIONS)[number];

/** Body fields for POST /api/documents/upload (multipart/form-data text fields). */
export const uploadDocumentSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    scope: documentScopeSchema,
    courseId: z.string().uuid("courseId must be a valid id").optional(),
    subject: z.string().trim().max(120).optional(),
    topic: z.string().trim().max(160).optional(),
    classId: z.string().trim().max(80).optional(),
    sourceType: sourceTypeSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.scope === "course" && !value.courseId) {
      ctx.addIssue({
        code: "custom",
        path: ["courseId"],
        message: "courseId is required for course-scoped documents",
      });
    }
  });
export type UploadDocumentInput = z.infer<typeof uploadDocumentSchema>;

export const updateDocumentSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    subject: z.string().trim().max(120).optional(),
    topic: z.string().trim().max(160).optional(),
    classId: z.string().trim().max(80).optional(),
    sourceType: sourceTypeSchema.optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: "Provide at least one field to update",
  });
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;

export const documentSchema = z.object({
  id: z.string(),
  title: z.string(),
  originalFilename: z.string(),
  mimeType: z.string(),
  extension: z.string(),
  fileSize: z.number().int().nonnegative(),
  scope: documentScopeSchema,
  courseId: z.string().nullable(),
  courseTitle: z.string().nullable(),
  ownerId: z.string(),
  uploadedBy: z.string(),
  uploaderName: z.string().nullable(),
  classId: z.string(),
  subject: z.string(),
  topic: z.string(),
  sourceType: sourceTypeSchema,
  status: documentStatusSchema,
  errorMessage: z.string().nullable(),
  chunkCount: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative(),
  embeddingProvider: z.string().nullable(),
  embeddingModel: z.string().nullable(),
  embeddingDimension: z.number().int().nullable(),
  indexedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DocumentRecordDto = z.infer<typeof documentSchema>;

export const documentListQuerySchema = z.object({
  scope: documentScopeSchema.optional(),
  courseId: z.string().uuid().optional(),
  status: documentStatusSchema.optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;

export const documentListResponseSchema = z.object({
  items: z.array(documentSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type DocumentListResponse = z.infer<typeof documentListResponseSchema>;

export const documentUploadResponseSchema = z.object({
  document: documentSchema,
  message: z.string(),
});
export type DocumentUploadResponse = z.infer<typeof documentUploadResponseSchema>;
