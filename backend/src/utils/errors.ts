import { ZodError } from "zod";
import { API_ERROR_CODES } from "@ai-tutor/shared";

export interface AppErrorOptions {
  details?: unknown;
  retryable?: boolean;
  cause?: unknown;
}

/** Operational error carrying an HTTP status, a stable code and a safe user-facing message. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}

export const badRequest = (message: string, code: string = "BAD_REQUEST", details?: unknown): AppError =>
  new AppError(400, code, message, { details });

export const unauthorized = (message = "Please sign in to continue."): AppError =>
  new AppError(401, API_ERROR_CODES.UNAUTHORIZED, message);

export const forbidden = (
  message = "You do not have permission to perform this action.",
): AppError => new AppError(403, API_ERROR_CODES.FORBIDDEN, message);

export const notFound = (message = "The requested resource was not found."): AppError =>
  new AppError(404, API_ERROR_CODES.NOT_FOUND, message);

export const conflict = (message: string, code: string = API_ERROR_CODES.CONFLICT): AppError =>
  new AppError(409, code, message);

export const payloadTooLarge = (message: string): AppError =>
  new AppError(413, API_ERROR_CODES.PAYLOAD_TOO_LARGE, message);

export const unsupportedMediaType = (message: string): AppError =>
  new AppError(415, API_ERROR_CODES.UNSUPPORTED_MEDIA_TYPE, message);

export const tooManyRequests = (message = "Too many requests. Please slow down and try again shortly."): AppError =>
  new AppError(429, API_ERROR_CODES.RATE_LIMITED, message, { retryable: true });

export const serviceUnavailable = (
  message: string,
  code: string = API_ERROR_CODES.INTERNAL_ERROR,
  retryable = true,
  cause?: unknown,
): AppError => new AppError(503, code, message, { retryable, cause });

export const upstreamError = (
  message: string,
  code: string = API_ERROR_CODES.INTERNAL_ERROR,
  options: AppErrorOptions = {},
): AppError => new AppError(502, code, message, { retryable: true, ...options });

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  return name === "AbortError" || name === "TimeoutError";
}

export function formatZodIssues(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    return new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "The request contains invalid data.", {
      details: formatZodIssues(error),
    });
  }
  if (isAbortError(error)) {
    return new AppError(499, "REQUEST_ABORTED", "The request was cancelled.", { retryable: true });
  }
  return new AppError(
    500,
    API_ERROR_CODES.INTERNAL_ERROR,
    "Something went wrong on our side. Please try again.",
    { retryable: true, cause: error },
  );
}
