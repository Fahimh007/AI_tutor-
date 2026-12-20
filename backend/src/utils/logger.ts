import pino, { type Logger as PinoLogger } from "pino";
import type { AppConfig } from "../config/env.js";

const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "*.password",
  "*.passwordHash",
  "*.apiKey",
  "*.token",
  "*.authorization",
  "config.LLM_API_KEY",
  "config.EMBEDDING_API_KEY",
  "config.SEARCH_API_KEY",
  "config.JWT_SECRET",
  "config.jwtSecret",
];

export type Logger = PinoLogger;

export function createLogger(config: Pick<AppConfig, "NODE_ENV" | "LOG_LEVEL">): Logger {
  return pino({
    level: config.NODE_ENV === "test" ? "silent" : config.LOG_LEVEL,
    base: { service: "ai-tutor-backend" },
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  });
}

export const nullLogger: Logger = pino({ level: "silent" });
