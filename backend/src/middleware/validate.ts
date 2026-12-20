import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodType } from "zod";

type Source = "body" | "query" | "params";

/**
 * Validates and replaces req[source] with the parsed (and coerced) value.
 * Express 5 exposes req.query via a getter, so it is redefined with defineProperty.
 */
export function validate(schema: ZodType, source: Source = "body"): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const parsed = schema.parse((req as unknown as Record<string, unknown>)[source] ?? {});
    if (source === "query") {
      Object.defineProperty(req, "query", { value: parsed, writable: true, configurable: true, enumerable: true });
    } else if (source === "body") {
      req.body = parsed;
    } else {
      Object.defineProperty(req, "params", { value: parsed, writable: true, configurable: true, enumerable: true });
    }
    next();
  };
}
