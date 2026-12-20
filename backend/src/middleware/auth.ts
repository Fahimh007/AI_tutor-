import type { NextFunction, Request, Response } from "express";
import { unauthorized } from "../utils/errors.js";
import type { AuthService } from "../services/auth/auth.service.js";

export const SESSION_COOKIE = "ai_tutor_session";

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const cookieToken = cookies?.[SESSION_COOKIE];
  return typeof cookieToken === "string" && cookieToken ? cookieToken : null;
}

/** Resolves a session cookie or Bearer token to req.user; rejects with 401 when required. */
export function createRequireAuth(authService: AuthService) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractToken(req);
      if (!token) throw unauthorized();
      const user = await authService.resolveToken(token);
      if (!user) throw unauthorized("Your session has expired. Please sign in again.");
      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}
