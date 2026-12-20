import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import { ALLOWED_UPLOAD_EXTENSIONS, type AllowedUploadExtension } from "@ai-tutor/shared";
import { badRequest, payloadTooLarge, unsupportedMediaType } from "./errors.js";

export interface ValidatedUpload {
  extension: AllowedUploadExtension;
  mimeType: string;
  baseName: string;
}

const MIME_BY_EXTENSION: Record<AllowedUploadExtension, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  html: "text/html",
  htm: "text/html",
};

/** Produces a safe display filename (no path components, control characters, or excessive length). */
export function sanitizeOriginalFilename(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/"));
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "document").slice(0, 200);
}

function hasBinaryControlCharacters(text: string): boolean {
  // Tabs, newlines and carriage returns are fine; other C0 controls indicate binary content.
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text.slice(0, 8192));
}

/**
 * Validates upload type by extension AND magic bytes:
 * - PDF and DOCX must have a matching binary signature (renamed executables are rejected)
 * - text-based formats must be valid UTF-8-ish text without binary control characters or NUL bytes
 */
export async function validateUploadFile(buffer: Buffer, originalFilename: string, maxBytes: number): Promise<ValidatedUpload> {
  if (buffer.length === 0) throw badRequest("The uploaded file is empty.");
  if (buffer.length > maxBytes) {
    throw payloadTooLarge(`The file is too large. Maximum size is ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  const safeName = sanitizeOriginalFilename(originalFilename);
  const ext = path.extname(safeName).replace(/^\./, "").toLowerCase();
  if (!(ALLOWED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
    throw unsupportedMediaType(
      `Unsupported file type${ext ? ` ".${ext}"` : ""}. Upload a PDF, DOCX, TXT, Markdown, or HTML file.`,
    );
  }
  const extension = ext as AllowedUploadExtension;
  const baseName = safeName.slice(0, safeName.length - (ext.length + 1)).trim() || "Document";
  const detected = await fileTypeFromBuffer(buffer).catch(() => undefined);

  if (extension === "pdf") {
    if (!detected || detected.ext !== "pdf") {
      throw unsupportedMediaType("This file has a .pdf extension but is not a valid PDF document.");
    }
    return { extension, mimeType: "application/pdf", baseName };
  }
  if (extension === "docx") {
    const isDocx =
      detected?.ext === "docx" ||
      detected?.mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (!isDocx) {
      throw unsupportedMediaType("This file has a .docx extension but is not a valid Word document.");
    }
    return { extension, mimeType: MIME_BY_EXTENSION.docx, baseName };
  }

  // Text formats: reject anything detected as a binary/other format.
  if (detected && !(extension === "html" || extension === "htm") && detected.ext !== "txt") {
    throw unsupportedMediaType(`The file content (${detected.ext}) does not match its .${extension} extension.`);
  }
  if (detected && (extension === "html" || extension === "htm") && detected.ext !== "xml" && detected.ext !== "html") {
    throw unsupportedMediaType("The file content does not match its HTML extension.");
  }
  const text = buffer.toString("utf8");
  if (text.includes("\u0000") || text.includes("\uFFFD") || hasBinaryControlCharacters(text)) {
    throw unsupportedMediaType("The file does not look like readable UTF-8 text.");
  }
  if (text.trim().length === 0) throw badRequest("The uploaded file is empty.");
  return { extension, mimeType: MIME_BY_EXTENSION[extension], baseName };
}
