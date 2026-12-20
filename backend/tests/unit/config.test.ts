import { describe, expect, it } from "vitest";
import path from "node:path";
import { loadConfig, ROOT_DIR } from "../../src/config/env.js";

const env = (overrides: Record<string, string> = {}): NodeJS.ProcessEnv =>
  ({
    NODE_ENV: "test",
    ...overrides,
  }) as NodeJS.ProcessEnv;

describe("loadConfig", () => {
  it("applies safe defaults when optional values are missing", () => {
    const config = loadConfig(env());
    expect(config.NODE_ENV).toBe("test");
    expect(config.LLM_PROVIDER).toBe("openai");
    expect(config.llmConfigured).toBe(false);
    expect(config.EMBEDDING_PROVIDER).toBe("local");
    expect(config.embeddingsConfigured).toBe(true);
    expect(config.embeddingsModelResolved).toBe("Xenova/bge-small-en-v1.5");
    expect(config.searchConfigured).toBe(false);
    expect(config.RETRIEVAL_MODE).toBe("hybrid");
    expect(config.cookieSecure).toBe(false);
    expect(config.uploadDirAbs).toBe(path.resolve(ROOT_DIR, "./uploads"));
    expect(config.CHUNK_SIZE_TOKENS).toBe(1000);
    expect(config.CHUNK_OVERLAP_TOKENS).toBe(150);
    expect(config.RERANK_TOP_K).toBe(5);
    expect(config.RETRIEVAL_TOP_K).toBe(12);
  });

  it("treats empty strings as unset and coerces numeric / boolean strings", () => {
    const config = loadConfig(
      env({
        LLM_MODEL: "",
        LLM_API_KEY: "   ",
        CHUNK_SIZE_TOKENS: "900",
        CHUNK_OVERLAP_TOKENS: "120",
        ALLOW_REGISTRATION: "off",
        SEARCH_FETCH_PAGES: "no",
        TRUST_PROXY: "yes",
        MAX_UPLOAD_SIZE_MB: "25",
      }),
    );
    expect(config.llmConfigured).toBe(false);
    expect(config.CHUNK_SIZE_TOKENS).toBe(900);
    expect(config.CHUNK_OVERLAP_TOKENS).toBe(120);
    expect(config.ALLOW_REGISTRATION).toBe(false);
    expect(config.SEARCH_FETCH_PAGES).toBe(false);
    expect(config.TRUST_PROXY).toBe(true);
    expect(config.MAX_UPLOAD_SIZE_MB).toBe(25);
  });

  it("derives llmConfigured per provider", () => {
    expect(loadConfig(env({ LLM_PROVIDER: "openai", LLM_MODEL: "gpt-x", LLM_API_KEY: "k" })).llmConfigured).toBe(true);
    expect(loadConfig(env({ LLM_PROVIDER: "openai", LLM_MODEL: "gpt-x", LLM_BASE_URL: "http://localhost:8000/v1" })).llmConfigured).toBe(true);
    expect(loadConfig(env({ LLM_PROVIDER: "openai", LLM_MODEL: "gpt-x" })).llmConfigured).toBe(false);
    expect(loadConfig(env({ LLM_PROVIDER: "ollama", LLM_MODEL: "llama3" })).llmConfigured).toBe(true);
    expect(loadConfig(env({ LLM_PROVIDER: "ollama" })).llmConfigured).toBe(false);
    expect(loadConfig(env({ LLM_PROVIDER: "anthropic", LLM_MODEL: "claude", LLM_API_KEY: "k" })).llmConfigured).toBe(true);
    expect(loadConfig(env({ LLM_PROVIDER: "anthropic", LLM_MODEL: "claude" })).llmConfigured).toBe(false);
    expect(loadConfig(env({ LLM_PROVIDER: "google", LLM_MODEL: "gemini", LLM_API_KEY: "k" })).llmConfigured).toBe(true);
  });

  it("derives embeddingsConfigured and the resolved default model", () => {
    const local = loadConfig(env({ EMBEDDING_PROVIDER: "local" }));
    expect(local.embeddingsModelResolved).toBe("Xenova/bge-small-en-v1.5");
    const ollama = loadConfig(env({ EMBEDDING_PROVIDER: "ollama" }));
    expect(ollama.embeddingsConfigured).toBe(true);
    expect(ollama.embeddingsModelResolved).toBe("bge-m3");
    expect(loadConfig(env({ EMBEDDING_PROVIDER: "openai" })).embeddingsConfigured).toBe(false);
    expect(
      loadConfig(env({ EMBEDDING_PROVIDER: "openai", EMBEDDING_MODEL: "text-embedding-3-small", EMBEDDING_API_KEY: "k" }))
        .embeddingsConfigured,
    ).toBe(true);
    expect(
      loadConfig(env({ EMBEDDING_PROVIDER: "openai", EMBEDDING_MODEL: "bge-m3", EMBEDDING_BASE_URL: "http://localhost:11434/v1" }))
        .embeddingsConfigured,
    ).toBe(true);
  });

  it("derives searchConfigured only when a provider and key are both present", () => {
    expect(loadConfig(env({ SEARCH_PROVIDER: "tavily" })).searchConfigured).toBe(false);
    expect(loadConfig(env({ SEARCH_PROVIDER: "tavily", SEARCH_API_KEY: "tvly-x" })).searchConfigured).toBe(true);
    expect(loadConfig(env({ SEARCH_PROVIDER: "brave", SEARCH_API_KEY: "bsa-x" })).searchConfigured).toBe(true);
    expect(loadConfig(env({ SEARCH_PROVIDER: "none", SEARCH_API_KEY: "x" })).searchConfigured).toBe(false);
  });

  it("parses blocked domains into a clean lowercase list", () => {
    const config = loadConfig(env({ SEARCH_BLOCKED_DOMAINS: " Spam.com , ads.example.org ,, " }));
    expect(config.blockedSearchDomains).toEqual(["spam.com", "ads.example.org"]);
  });

  it("rejects an overlap that is not smaller than the chunk size", () => {
    expect(() => loadConfig(env({ CHUNK_SIZE_TOKENS: "500", CHUNK_OVERLAP_TOKENS: "500" }))).toThrow(/CHUNK_OVERLAP_TOKENS/);
    expect(() => loadConfig(env({ CHUNK_SIZE_TOKENS: "500", CHUNK_OVERLAP_TOKENS: "600" }))).toThrow(/Invalid environment configuration/);
  });

  it("rejects a rerank size larger than the candidate pool", () => {
    expect(() => loadConfig(env({ RETRIEVAL_TOP_K: "4", RERANK_TOP_K: "6" }))).toThrow(/RERANK_TOP_K/);
  });

  it("rejects out-of-range numeric values and unknown providers", () => {
    expect(() => loadConfig(env({ PORT: "99999" }))).toThrow(/PORT/);
    expect(() => loadConfig(env({ LLM_PROVIDER: "unknown" }))).toThrow(/LLM_PROVIDER/);
    expect(() => loadConfig(env({ SEARCH_MAX_RESULTS: "50" }))).toThrow(/SEARCH_MAX_RESULTS/);
  });

  it("requires a strong JWT secret in production and marks cookies secure there", () => {
    expect(() => loadConfig(env({ NODE_ENV: "production" }))).toThrow(/JWT_SECRET/);
    expect(() => loadConfig(env({ NODE_ENV: "production", JWT_SECRET: "too-short" }))).toThrow(/JWT_SECRET/);
    const prod = loadConfig(
      env({ NODE_ENV: "production", JWT_SECRET: "p".repeat(40), ALLOW_REGISTRATION: "false" }),
    );
    expect(prod.isProduction).toBe(true);
    expect(prod.cookieSecure).toBe(true);
    expect(prod.ALLOW_REGISTRATION).toBe(false);
    expect(prod.jwtSecret).toHaveLength(40);
  });

  it("allows explicitly disabling secure cookies in production", () => {
    const prod = loadConfig(env({ NODE_ENV: "production", JWT_SECRET: "p".repeat(40), COOKIE_SECURE: "false" }));
    expect(prod.cookieSecure).toBe(false);
  });
});
