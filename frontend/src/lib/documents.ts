import {
  ALLOWED_UPLOAD_EXTENSIONS,
  type Course,
  type DocumentRecordDto,
  type DocumentScope,
  type DocumentStatus,
  type SourceType,
  type User,
} from "@ai-tutor/shared";
import { formatBytes } from "./format";

/** Mirrors the default `MAX_UPLOAD_SIZE_MB` in `.env.example`; the server remains the source of truth. */
export const CLIENT_MAX_UPLOAD_MB = 20;
export const CLIENT_MAX_UPLOAD_BYTES = CLIENT_MAX_UPLOAD_MB * 1024 * 1024;

export const SOURCE_TYPE_OPTIONS: Array<{ value: SourceType; label: string }> = [
  { value: "textbook", label: "Textbook" },
  { value: "lecture_notes", label: "Lecture notes" },
  { value: "handout", label: "Handout" },
  { value: "research_paper", label: "Research paper" },
  { value: "other", label: "Other" },
];

export function sourceTypeLabel(value: SourceType | string): string {
  return SOURCE_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? "Other";
}

export const SCOPE_LABELS: Record<DocumentScope, string> = {
  global: "Global library",
  course: "Course",
  personal: "Personal",
};

export const STATUS_LABELS: Record<DocumentStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
};

export const ACCEPT_ATTRIBUTE = ALLOWED_UPLOAD_EXTENSIONS.map((extension) => `.${extension}`).join(",");

export function fileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

/** Client-side pre-check so users get instant feedback; the server re-validates type, size and magic bytes. */
export function validateUploadCandidate(file: File): string | null {
  const extension = fileExtension(file.name);
  if (!extension || !(ALLOWED_UPLOAD_EXTENSIONS as readonly string[]).includes(extension)) {
    return "Choose a PDF, TXT, Markdown, DOCX, or HTML file.";
  }
  if (file.size === 0) return "That file is empty. Choose a document with content.";
  if (file.size > CLIENT_MAX_UPLOAD_BYTES) {
    return `That file is ${formatBytes(file.size)}. The limit is ${CLIENT_MAX_UPLOAD_MB} MB.`;
  }
  return null;
}

/** Whether the signed-in user may edit, reindex, or delete a document (mirrors backend rules). */
export function canManageDocument(
  doc: Pick<DocumentRecordDto, "ownerId" | "scope" | "courseId">,
  user: User | null,
  courses: Course[],
): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (doc.ownerId === user.id) return true;
  if (doc.scope === "course" && doc.courseId) {
    const course = courses.find((item) => item.id === doc.courseId);
    return course?.role === "owner" || course?.role === "teacher" || course?.role === "admin";
  }
  return false;
}

/** File icon label shown in the extension badge, e.g. "PDF". */
export function extensionBadge(extension: string): string {
  const normalized = extension.toLowerCase();
  if (normalized === "markdown") return "MD";
  if (normalized === "htm") return "HTML";
  return normalized.toUpperCase().slice(0, 4) || "FILE";
}

/** Human title for a status, e.g. used in ARIA labels. */
export function documentStatusDescription(doc: Pick<DocumentRecordDto, "status" | "title">): string {
  return `${doc.title}: ${STATUS_LABELS[doc.status].toLowerCase()}`;
}
