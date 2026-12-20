import type { Request, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { AppConfig } from "../config/env.js";
import { tooManyRequests } from "../utils/errors.js";

function passthrough(): RequestHandler {
  return (_req, _res, next) => next();
}

/**
 * Configures a rate limiter. When disabled it becomes a pass-through.
 * Limiters applied after authentication are keyed by user id (never by raw IP).
 */
export function createRateLimiter(
  config: Pick<AppConfig, "RATE_LIMIT_ENABLED" | "RATE_LIMIT_WINDOW_MS">,
  options: { limit: number; keyByUser?: boolean },
): RequestHandler {
  if (!config.RATE_LIMIT_ENABLED) return passthrough();
  return rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: options.keyByUser
      ? (req: Request) => `user:${req.user?.id ?? "anonymous"}`
      : undefined,
    handler: (_req, _res, next) => {
      next(tooManyRequests());
    },
  });
}
