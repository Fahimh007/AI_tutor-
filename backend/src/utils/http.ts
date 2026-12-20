import type { Request } from "express";

/** Reads a single route parameter (Express 5 types params values as string | string[]). */
export function routeParam(req: Request, name: string): string {
  const value = (req.params as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
