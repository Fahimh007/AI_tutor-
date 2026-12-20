import type {
  CourseRole,
  DocumentScope,
  DocumentStatus,
  EducationLevel,
  MessageMetadata,
  MessageStatus,
  RetrievalMode,
  Source,
  SourceType,
  UserRole,
} from "@ai-tutor/shared";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  role: UserRole;
  educationLevel: EducationLevel | null;
  createdAt: string;
}

export interface CourseRecord {
  id: string;
  title: string;
  subject: string;
  description: string;
  gradeLevel: string | null;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  role: CourseRole | null;
  createdAt: string;
}

export interface CourseMemberRecord {
  userId: string;
  email: string;
  displayName: string;
  role: CourseRole;
  enrolledAt: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  originalFilename: string;
  storedFilename: string | null;
  mimeType: string;
  extension: string;
  fileSize: number;
  contentHash: string | null;
  scope: DocumentScope;
  courseId: string | null;
  courseTitle: string | null;
  ownerId: string;
  uploadedBy: string;
  uploaderName: string | null;
  classId: string;
  subject: string;
  topic: string;
  sourceType: SourceType;
  status: DocumentStatus;
  errorMessage: string | null;
  chunkCount: number;
  pageCount: number;
  embeddingProvider: string | null;
  embeddingModel: string | null;
  embeddingDimension: number | null;
  indexedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentListFilter {
  scope?: DocumentScope;
  courseId?: string;
  status?: DocumentStatus;
  q?: string;
  limit: number;
  offset: number;
}

export interface IngestionJobRecord {
  id: string;
  documentId: string;
  status: "queued" | "processing" | "ready" | "failed";
  attempts: number;
  maxAttempts: number;
}

export interface ConversationRecord {
  id: string;
  userId: string;
  courseId: string | null;
  title: string;
  retrievalMode: RetrievalMode;
  summary: string | null;
  summaryUpto: number;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  clientMessageId: string | null;
  retrievalMode: RetrievalMode | null;
  courseId: string | null;
  sources: Source[];
  metadata: MessageMetadata;
  createdAt: string;
}

export interface KnowledgeBaseMetaRecord {
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimension: number | null;
  chunkSizeTokens: number | null;
  chunkOverlapTokens: number | null;
  updatedAt: string;
}

export interface ConversationWithMeta extends ConversationRecord {
  messageCount: number;
  preview: string;
}
