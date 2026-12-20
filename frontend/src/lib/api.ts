import type {
  AuthResponse,
  ChatRequest,
  ConversationDetail,
  ConversationListResponse,
  Course,
  CourseMember,
  CreateCourseInput,
  DocumentListQuery,
  DocumentListResponse,
  DocumentRecordDto,
  DocumentUploadResponse,
  LoginInput,
  PublicConfig,
  RegisterInput,
  UpdateConversationInput,
  UpdateDocumentInput,
  UploadDocumentInput,
} from "@ai-tutor/shared";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

/** Absolute URL for an API path (e.g. `/auth/login`). */
export function apiUrl(path: string): string {
  return `${API_BASE}/api${path.startsWith("/") ? path : `/${path}`}`;
}

/** Error thrown for any non-2xx API response, carrying the backend's structured error. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    retryable?: boolean;
    details?: unknown;
    requestId?: string;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
    this.requestId = options.requestId;
  }
}

interface ErrorEnvelope {
  error?: {
    code?: unknown;
    message?: unknown;
    retryable?: unknown;
    details?: unknown;
    requestId?: unknown;
  };
}

/** Builds an ApiError from a failed fetch Response (JSON error envelope or plain-text proxy error). */
export async function toApiError(response: Response): Promise<ApiError> {
  let envelope: ErrorEnvelope | null = null;
  try {
    const text = await response.text();
    if (text) envelope = JSON.parse(text) as ErrorEnvelope;
  } catch {
    // Non-JSON body (e.g. a proxy error page); fall through to a generic message.
  }
  const error = envelope?.error;
  const fallbackMessage =
    response.status === 429
      ? "Too many requests. Wait a moment and try again."
      : response.status >= 500
        ? "The server ran into a problem. Please try again."
        : `The request failed (HTTP ${response.status}).`;
  return new ApiError({
    status: response.status,
    code: typeof error?.code === "string" ? error.code : `HTTP_${response.status}`,
    message: typeof error?.message === "string" && error.message ? error.message : fallbackMessage,
    retryable: typeof error?.retryable === "boolean" ? error.retryable : response.status >= 500 || response.status === 429,
    details: error?.details,
    requestId: typeof error?.requestId === "string" ? error.requestId : undefined,
  });
}

/** Human-friendly message for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/** Maps backend Zod validation details (`[{ path, message }]`) to a field → message record. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return {};
  const result: Record<string, string> = {};
  for (const item of error.details) {
    if (item && typeof item === "object") {
      const path = (item as { path?: unknown }).path;
      const message = (item as { message?: unknown }).message;
      if (typeof path === "string" && typeof message === "string" && path && !(path in result)) {
        result[path] = message;
      }
    }
  }
  return result;
}

/** Reads a friendly message for a specific field from `fieldErrors`, if present. */
export function fieldError(error: unknown, field: string): string | undefined {
  const errors = fieldErrors(error);
  if (errors[field]) return errors[field];
  // Zod may report nested paths such as `file.size`; fall back to the top-level segment.
  const prefix = Object.keys(errors).find((key) => key.startsWith(`${field}.`));
  return prefix ? errors[prefix] : undefined;
}

const AUTH_ENDPOINTS = ["/auth/"];

/** Dispatched on window when an authenticated request returns 401 so the app can sign out cleanly. */
export const UNAUTHORIZED_EVENT = "ai-tutor:unauthorized";

type QueryValue = string | number | boolean | null | undefined;

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** Plain objects are sent as JSON; FormData is sent as-is. */
  body?: unknown;
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
}

function buildPath(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Core JSON fetch wrapper: same-origin cookies, structured errors, 204 handling. */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, query, signal } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(apiUrl(buildPath(path, query)), {
      method,
      headers,
      body: payload,
      credentials: "include",
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Couldn't reach the server. Check your connection and try again.",
      retryable: true,
    });
  }

  if (!response.ok) {
    if (response.status === 401 && !AUTH_ENDPOINTS.some((prefix) => path.startsWith(prefix))) {
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    }
    throw await toApiError(response);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/* -------------------------- Knowledge base health -------------------------- */

export interface KnowledgeBaseHealth {
  ok: boolean;
  message: string;
  chroma: { ok: boolean; collection: string; chunkCount: number; error?: string };
  embeddings: {
    configured: boolean;
    provider: string;
    model: string;
    dimension: number | null;
    prefixConfigured: boolean;
  };
  knowledgeBase: {
    compatible: boolean;
    readyDocuments: number;
    indexedChunks: number;
    indexing: {
      provider: string;
      model: string;
      dimension: number | null;
      chunkSizeTokens: number;
      chunkOverlapTokens: number;
      updatedAt: string;
    } | null;
  };
  ingestion: { queued: number; processing: number; ready: number; failed: number };
  webSearch: { configured: boolean; provider: string };
}

/* -------------------------------- Endpoints -------------------------------- */

export const api = {
  auth: {
    config: () => apiFetch<PublicConfig>("/auth/config"),
    me: () => apiFetch<{ user: import("@ai-tutor/shared").User }>("/auth/me"),
    login: (input: LoginInput) => apiFetch<AuthResponse>("/auth/login", { method: "POST", body: input }),
    register: (input: RegisterInput) => apiFetch<AuthResponse>("/auth/register", { method: "POST", body: input }),
    logout: () => apiFetch<void>("/auth/logout", { method: "POST" }),
  },
  conversations: {
    list: () => apiFetch<ConversationListResponse>("/conversations"),
    get: (id: string, signal?: AbortSignal) =>
      apiFetch<ConversationDetail>(`/conversations/${encodeURIComponent(id)}`, { signal }),
    rename: (id: string, input: UpdateConversationInput) =>
      apiFetch<ConversationDetail>(`/conversations/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
    remove: (id: string) => apiFetch<void>(`/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },
  courses: {
    list: () => apiFetch<{ items: Course[] }>("/courses"),
    get: (id: string) => apiFetch<{ course: Course }>(`/courses/${encodeURIComponent(id)}`),
    create: (input: CreateCourseInput) => apiFetch<{ course: Course }>("/courses", { method: "POST", body: input }),
    members: (id: string) => apiFetch<{ items: CourseMember[] }>(`/courses/${encodeURIComponent(id)}/members`),
    addMember: (id: string, email: string) =>
      apiFetch<{ member: CourseMember }>(`/courses/${encodeURIComponent(id)}/members`, {
        method: "POST",
        body: { email },
      }),
    removeMember: (id: string, userId: string) =>
      apiFetch<void>(`/courses/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, {
        method: "DELETE",
      }),
  },
  documents: {
    list: (query: Partial<DocumentListQuery>, signal?: AbortSignal) =>
      apiFetch<DocumentListResponse>("/documents", { query: query as Record<string, QueryValue>, signal }),
    get: (id: string) => apiFetch<{ document: DocumentRecordDto }>(`/documents/${encodeURIComponent(id)}`),
    upload: (file: File, input: UploadDocumentInput) => {
      const form = new FormData();
      form.set("file", file, file.name);
      for (const [key, value] of Object.entries(input)) {
        if (value !== undefined && value !== null && value !== "") form.set(key, String(value));
      }
      return apiFetch<DocumentUploadResponse>("/documents/upload", { method: "POST", body: form });
    },
    update: (id: string, input: UpdateDocumentInput) =>
      apiFetch<{ document: DocumentRecordDto }>(`/documents/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: input,
      }),
    remove: (id: string) => apiFetch<void>(`/documents/${encodeURIComponent(id)}`, { method: "DELETE" }),
    reindex: (id: string) =>
      apiFetch<{ document: DocumentRecordDto; message: string }>(`/documents/${encodeURIComponent(id)}/reindex`, {
        method: "POST",
      }),
  },
  knowledgeBase: {
    health: (signal?: AbortSignal) => apiFetch<KnowledgeBaseHealth>("/knowledge-base/health", { signal }),
  },
};

export type { ChatRequest };
