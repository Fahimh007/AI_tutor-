import type { NextFunction, Request, Response } from "express";
import { MulterError } from "multer";
import { API_ERROR_CODES } from "@ai-tutor/shared";
import { AppError, formatZodIssues, payloadTooLarge, toAppError } from "../utils/errors.js";
import { ZodError } from "zod";
import type { Logger } from "../utils/logger.js";

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, API_ERROR_CODES.NOT_FOUND, "The requested endpoint was not found."));
}

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    retryable: boolean;
    requestId?: string;
  };
}

function normalizeError(error: unknown): AppError {
  if (error instanceof MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") return payloadTooLarge("The uploaded file exceeds the size limit.");
    return new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, `Upload error: ${error.message}`);
  }
  if (error instanceof ZodError) {
    return new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "The request contains invalid data.", {
      details: formatZodIssues(error),
    });
  }
  // body-parser JSON syntax / size errors
  if (error && typeof error === "object") {
    const record = error as { type?: string; status?: number; statusCode?: number };
    if (record.type === "entity.too.large") return payloadTooLarge("The request body is too large.");
    if (record.type === "entity.parse.failed") {
      return new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "The request body is not valid JSON.");
    }
    if (record.type === "parameters.too.many") {
      return new AppError(413, API_ERROR_CODES.VALIDATION_ERROR, "Too many request parameters.");
    }
  }
  return toAppError(error);
}

export function createErrorHandler(logger: Logger) {
  return (error: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const appError = normalizeError(error);
    const requestId = (req as Request & { id?: string | number }).id;
    if (res.headersSent) {
      // SSE and other streaming responses are already committed; nothing safe to send as JSON.
      if (!res.writableEnded) res.end();
      return;
    }
    if (appError.status >= 500) {
      logger.error(
        {
          err: error instanceof Error ? error.message : String(error),
          code: appError.code,
          status: appError.status,
          method: req.method,
          path: req.originalUrl,
          requestId,
        },
        "Request failed",
      );
    }
    const body: ErrorBody = {
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.details !== undefined ? { details: appError.details } : {}),
        retryable: appError.retryable,
        ...(requestId !== undefined ? { requestId: String(requestId) } : {}),
      },
    };
    res.status(appError.status).json(body);
  };
}
