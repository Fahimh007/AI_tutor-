import { loadConfig, type AppConfig } from "../../src/config/env.js";
import { nullLogger, type Logger } from "../../src/utils/logger.js";
import type {
  ChatMessage,
  ChatModelAdapter,
  LlmInvokeResult,
  LlmStreamChunk,
} from "../../src/services/ai/llm.service.js";
import type { EmbeddingsProvider } from "../../src/services/rag/embedding.service.js";
import type { SearchProvider } from "../../src/services/search/providers.js";
import type { RawWebResult } from "../../src/services/search/types.js";

export const TEST_JWT_SECRET = "unit-test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz";

/** Builds a fully-resolved AppConfig from an isolated environment (never reads the real .env). */
export function testConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    JWT_SECRET: TEST_JWT_SECRET,
    EMBEDDING_PROVIDER: "local",
    SEARCH_PROVIDER: "none",
    ...overrides,
  } as NodeJS.ProcessEnv);
}

export const silentLogger: Logger = nullLogger;

export interface FakeChatModelScript {
  provider?: string;
  model?: string;
  invoke?: (
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number },
  ) => Promise<LlmInvokeResult> | LlmInvokeResult;
  stream?: (
    messages: ChatMessage[],
    options?: { signal?: AbortSignal },
  ) => AsyncIterable<LlmStreamChunk> | Iterable<LlmStreamChunk>;
}

/** Deterministic ChatModelAdapter for tests. Records every call it receives. */
export class FakeChatModel implements ChatModelAdapter {
  readonly provider: string;
  readonly model: string;
  readonly invocations: ChatMessage[][] = [];
  readonly streamCalls: ChatMessage[][] = [];

  constructor(private readonly script: FakeChatModelScript) {
    this.provider = script.provider ?? "fake";
    this.model = script.model ?? "fake-model";
  }

  async invoke(
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number },
  ): Promise<LlmInvokeResult> {
    this.invocations.push(messages);
    if (!this.script.invoke) throw new Error("FakeChatModel: no invoke handler configured");
    return this.script.invoke(messages, options);
  }

  async *stream(messages: ChatMessage[], options?: { signal?: AbortSignal }): AsyncIterable<LlmStreamChunk> {
    this.streamCalls.push(messages);
    if (!this.script.stream) throw new Error("FakeChatModel: no stream handler configured");
    const iterable = this.script.stream(messages, options);
    for await (const chunk of iterable) {
      if (options?.signal?.aborted) {
        const error = new Error("Aborted");
        error.name = "AbortError";
        throw error;
      }
      yield chunk;
    }
  }
}

/** Streams a fixed list of text deltas with optional inter-chunk delay. */
export async function* streamDeltas(
  deltas: string[] | string,
  options: { delayMs?: number; usage?: { inputTokens: number; outputTokens: number; totalTokens: number } } = {},
): AsyncGenerator<LlmStreamChunk> {
  const list = typeof deltas === "string" ? [deltas] : deltas;
  for (const delta of list) {
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    yield { content: delta };
  }
  if (options.usage) yield { content: "", usage: options.usage };
}

export class FakeEmbeddingsProvider implements EmbeddingsProvider {
  readonly provider: "openai" | "ollama" | "local";
  readonly model: string;
  readonly calls: { kind: "query" | "documents"; texts: string[] }[] = [];
  failTimes = 0;
  failWith: unknown = new Error("embedding upstream failure");

  constructor(provider: "openai" | "ollama" | "local" = "local", model = "fake-embed") {
    this.provider = provider;
    this.model = model;
  }

  private maybeFail(): void {
    if (this.failTimes > 0) {
      this.failTimes -= 1;
      throw this.failWith;
    }
  }

  /** Deterministic 8-dimensional vector derived from the text (hashed bag of words). */
  private vectorFor(text: string): number[] {
    const vector = new Array<number>(8).fill(0);
    for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
      let hash = 0;
      for (let i = 0; i < word.length; i += 1) hash = (hash * 31 + word.charCodeAt(i)) >>> 0;
      vector[hash % 8] += 1;
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
    return vector.map((value) => value / norm);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    this.calls.push({ kind: "documents", texts });
    this.maybeFail();
    return texts.map((text) => this.vectorFor(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    this.calls.push({ kind: "query", texts: [text] });
    this.maybeFail();
    return this.vectorFor(text);
  }
}

export class FakeSearchProvider implements SearchProvider {
  readonly name = "fake-search";
  readonly queries: Array<{ query: string; maxResults: number }> = [];
  responses: Array<RawWebResult[] | Error> = [];

  async search(query: string, options: { maxResults: number; signal: AbortSignal }): Promise<RawWebResult[]> {
    this.queries.push({ query, maxResults: options.maxResults });
    const next = this.responses.shift();
    if (next instanceof Error) throw next;
    return next ?? [];
  }
}
