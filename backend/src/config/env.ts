import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/** Repository root (works from both backend/src/config and backend/dist/config). */
export const ROOT_DIR = path.resolve(moduleDir, "../../..");

// Load the single root .env file. Existing process.env values take precedence.
dotenv.config({ path: path.join(ROOT_DIR, ".env"), quiet: true });

const DEV_JWT_SECRET = "dev-only-insecure-secret-change-me-before-production-0123456789";

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const optionalNumber = z.preprocess((value) => {
  const v = emptyToUndefined(value);
  if (v === undefined) return undefined;
  return typeof v === "string" ? Number(v) : v;
}, z.number().finite().optional());

const intWithDefault = (def: number, min = 0, max = 10_000_000) =>
  z.preprocess((value) => {
    const v = emptyToUndefined(value);
    if (v === undefined) return undefined;
    return typeof v === "string" ? Number(v) : v;
  }, z.number().int().min(min).max(max).default(def));

const floatWithDefault = (def: number, min = -1_000_000, max = 1_000_000) =>
  z.preprocess((value) => {
    const v = emptyToUndefined(value);
    if (v === undefined) return undefined;
    return typeof v === "string" ? Number(v) : v;
  }, z.number().finite().min(min).max(max).default(def));

const boolWithDefault = (def: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (["true", "1", "yes", "on"].includes(normalized)) return true;
      if (["false", "0", "no", "off"].includes(normalized)) return false;
    }
    return value;
  }, z.boolean().default(def));

const optionalBool = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  return value;
}, z.boolean().optional());

const envSchema = z
  .object({
    // Application
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: intWithDefault(5000, 1, 65535),
    FRONTEND_URL: z.string().default("http://localhost:5173"),
    TRUST_PROXY: boolWithDefault(false),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

    // LLM
    LLM_PROVIDER: z.enum(["openai", "ollama", "anthropic", "google"]).default("openai"),
    LLM_MODEL: optionalString,
    LLM_API_KEY: optionalString,
    LLM_BASE_URL: optionalString,
    LLM_TEMPERATURE: floatWithDefault(0.3, 0, 2),
    LLM_TIMEOUT_MS: intWithDefault(60_000, 1_000, 600_000),
    LLM_MAX_RETRIES: intWithDefault(2, 0, 10),
    LLM_MAX_OUTPUT_TOKENS: optionalNumber,
    ANALYZER_TIMEOUT_MS: intWithDefault(15_000, 500, 120_000),
    RERANK_PROVIDER: z.enum(["none", "llm"]).default("none"),

    // Embeddings
    EMBEDDING_PROVIDER: z.enum(["openai", "ollama", "local"]).default("local"),
    EMBEDDING_MODEL: optionalString,
    EMBEDDING_API_KEY: optionalString,
    EMBEDDING_BASE_URL: optionalString,
    EMBEDDING_QUERY_PREFIX: z.string().default(""),
    EMBEDDING_DOCUMENT_PREFIX: z.string().default(""),
    EMBEDDING_BATCH_SIZE: intWithDefault(32, 1, 256),
    EMBEDDING_TIMEOUT_MS: intWithDefault(30_000, 1_000, 300_000),
    EMBEDDING_CACHE_TTL_SECONDS: intWithDefault(600, 0, 86_400),

    // ChromaDB
    CHROMA_URL: z.string().default("http://localhost:8000"),
    CHROMA_COLLECTION: z.string().default("educational_knowledge"),

    // Web search
    SEARCH_PROVIDER: z.enum(["none", "tavily", "brave"]).default("none"),
    SEARCH_API_KEY: optionalString,
    SEARCH_MAX_RESULTS: intWithDefault(5, 1, 10),
    SEARCH_TIMEOUT_MS: intWithDefault(10_000, 1_000, 60_000),
    SEARCH_CACHE_TTL_SECONDS: intWithDefault(900, 0, 86_400),
    SEARCH_FETCH_PAGES: boolWithDefault(true),
    SEARCH_FETCH_TIMEOUT_MS: intWithDefault(4_000, 500, 30_000),
    SEARCH_MAX_QUERIES_PER_TURN: intWithDefault(1, 1, 3),
    WEB_MAX_CONTENT_CHARS: intWithDefault(1_800, 200, 8_000),
    WEB_MAX_CONTEXT_TOKENS: intWithDefault(3_000, 300, 30_000),
    SEARCH_BLOCKED_DOMAINS: z
      .string()
      .default(
        "pinterest.com,quora.com,answers.com,ehow.com,slideshare.net,scribd.com,coursehero.com,chegg.com,brainly.com,tiktok.com,facebook.com,instagram.com,x.com,twitter.com,reddit.com",
      ),

    // Database
    DATABASE_URL: z.string().default("postgresql://ai_tutor:ai_tutor@localhost:5432/ai_tutor"),
    DATABASE_POOL_MAX: intWithDefault(10, 1, 100),
    DATABASE_SSL: boolWithDefault(false),

    // Retrieval
    RETRIEVAL_TOP_K: intWithDefault(12, 1, 50),
    RERANK_TOP_K: intWithDefault(5, 1, 20),
    RETRIEVAL_MODE: z.enum(["rag", "web", "hybrid"]).default("hybrid"),
    RETRIEVAL_SCORE_THRESHOLD: floatWithDefault(0.25, -1, 1),
    RETRIEVAL_CACHE_TTL_SECONDS: intWithDefault(120, 0, 3_600),
    RAG_MAX_CONTEXT_TOKENS: intWithDefault(6_000, 500, 60_000),
    CHUNK_SIZE_TOKENS: intWithDefault(1_000, 100, 4_000),
    CHUNK_OVERLAP_TOKENS: intWithDefault(150, 0, 1_000),
    MIN_CHUNK_TOKENS: intWithDefault(80, 0, 500),
    MAX_CHUNKS_PER_DOCUMENT: intWithDefault(3_000, 1, 20_000),

    // Conversation memory
    CONVERSATION_WINDOW_MESSAGES: intWithDefault(12, 2, 100),
    CONVERSATION_SUMMARY_TRIGGER: intWithDefault(8, 2, 100),
    SUMMARY_TIMEOUT_MS: intWithDefault(20_000, 1_000, 120_000),

    // Security
    JWT_SECRET: optionalString,
    JWT_EXPIRES_IN: z.string().default("7d"),
    COOKIE_SECURE: optionalBool,
    COOKIE_MAX_AGE_MS: intWithDefault(7 * 24 * 60 * 60 * 1000, 60_000, 365 * 24 * 60 * 60 * 1000),
    MAX_UPLOAD_SIZE_MB: intWithDefault(20, 1, 200),
    UPLOAD_DIR: z.string().default("./uploads"),
    RETAIN_SOURCE_FILES: boolWithDefault(true),
    ALLOW_REGISTRATION: boolWithDefault(true),
    ALLOW_STUDENT_COURSE_UPLOADS: boolWithDefault(false),

    // Rate limiting
    RATE_LIMIT_ENABLED: boolWithDefault(true),
    RATE_LIMIT_WINDOW_MS: intWithDefault(60_000, 1_000, 3_600_000),
    RATE_LIMIT_MAX: intWithDefault(300, 1, 100_000),
    CHAT_RATE_LIMIT_MAX: intWithDefault(20, 1, 10_000),
    AUTH_RATE_LIMIT_MAX: intWithDefault(15, 1, 10_000),
    UPLOAD_RATE_LIMIT_MAX: intWithDefault(30, 1, 10_000),

    // Ingestion worker
    INGESTION_INLINE_WORKER: boolWithDefault(true),
    INGESTION_CONCURRENCY: intWithDefault(2, 1, 16),
    INGESTION_POLL_MS: intWithDefault(1_500, 100, 60_000),
    INGESTION_MAX_ATTEMPTS: intWithDefault(3, 1, 10),
  })
  .superRefine((value, ctx) => {
    if (value.CHUNK_OVERLAP_TOKENS >= value.CHUNK_SIZE_TOKENS) {
      ctx.addIssue({
        code: "custom",
        path: ["CHUNK_OVERLAP_TOKENS"],
        message: "CHUNK_OVERLAP_TOKENS must be smaller than CHUNK_SIZE_TOKENS",
      });
    }
    if (value.RERANK_TOP_K > value.RETRIEVAL_TOP_K) {
      ctx.addIssue({
        code: "custom",
        path: ["RERANK_TOP_K"],
        message: "RERANK_TOP_K must not exceed RETRIEVAL_TOP_K",
      });
    }
    if (value.NODE_ENV === "production") {
      if (!value.JWT_SECRET || value.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: "custom",
          path: ["JWT_SECRET"],
          message: "JWT_SECRET must be set to at least 32 characters in production",
        });
      }
    }
  });

export type AppConfig = z.infer<typeof envSchema> & {
  /** Resolved model id for the configured embedding provider ("" when not configured). */
  embeddingsModelResolved: string;
  llmConfigured: boolean;
  embeddingsConfigured: boolean;
  searchConfigured: boolean;
  uploadDirAbs: string;
  jwtSecret: string;
  cookieSecure: boolean;
  blockedSearchDomains: string[];
  isProduction: boolean;
};

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  const env = parsed.data;

  const embeddingsModelResolved =
    env.EMBEDDING_MODEL ??
    (env.EMBEDDING_PROVIDER === "local"
      ? "Xenova/bge-small-en-v1.5"
      : env.EMBEDDING_PROVIDER === "ollama"
        ? "bge-m3"
        : "");

  const llmConfigured =
    env.LLM_PROVIDER === "ollama"
      ? Boolean(env.LLM_MODEL)
      : env.LLM_PROVIDER === "openai"
        ? Boolean(env.LLM_MODEL && (env.LLM_API_KEY || env.LLM_BASE_URL))
        : Boolean(env.LLM_MODEL && env.LLM_API_KEY);

  const embeddingsConfigured =
    env.EMBEDDING_PROVIDER === "local"
      ? Boolean(embeddingsModelResolved)
      : env.EMBEDDING_PROVIDER === "ollama"
        ? Boolean(embeddingsModelResolved)
        : Boolean(embeddingsModelResolved && (env.EMBEDDING_API_KEY || env.EMBEDDING_BASE_URL));

  const searchConfigured = env.SEARCH_PROVIDER !== "none" && Boolean(env.SEARCH_API_KEY);

  return {
    ...env,
    embeddingsModelResolved,
    llmConfigured,
    embeddingsConfigured,
    searchConfigured,
    uploadDirAbs: path.isAbsolute(env.UPLOAD_DIR) ? env.UPLOAD_DIR : path.resolve(ROOT_DIR, env.UPLOAD_DIR),
    jwtSecret: env.JWT_SECRET ?? DEV_JWT_SECRET,
    cookieSecure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    blockedSearchDomains: env.SEARCH_BLOCKED_DOMAINS.split(",")
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean),
    isProduction: env.NODE_ENV === "production",
  };
}

let cached: AppConfig | null = null;

/** Process-wide lazily loaded configuration. */
export function getConfig(): AppConfig {
  if (!cached) cached = loadConfig(process.env);
  return cached;
}

/** Test helper: replace the process-wide config. */
export function setConfigForTests(config: AppConfig | null): void {
  cached = config;
  if (config) process.env.JWT_SECRET = config.jwtSecret;
}
