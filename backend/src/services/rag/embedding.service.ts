import { API_ERROR_CODES } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError, isAbortError, upstreamError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import { AsyncTtlCache } from "../../utils/cache.js";
import { withRetry } from "../../utils/retry.js";
import { sha256 } from "../../utils/text.js";

export interface EmbeddingsProvider {
  readonly provider: "openai" | "ollama" | "local";
  readonly model: string;
  embedDocuments(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  embedQuery(text: string, signal?: AbortSignal): Promise<number[]>;
}

export class OpenAiCompatibleEmbeddingsProvider implements EmbeddingsProvider {
  readonly provider = "openai" as const;
  readonly model: string;
  private readonly client: { embedDocuments(texts: string[]): Promise<number[][]>; embedQuery(text: string): Promise<number[]> };

  constructor(config: AppConfig) {
    if (!config.EMBEDDING_MODEL || (!config.EMBEDDING_API_KEY && !config.EMBEDDING_BASE_URL)) {
      throw new AppError(
        503,
        API_ERROR_CODES.EMBEDDING_ERROR,
        "Embeddings are not configured. Set EMBEDDING_MODEL and EMBEDDING_API_KEY or EMBEDDING_BASE_URL.",
      );
    }
    this.model = config.EMBEDDING_MODEL;
    const baseURL = config.EMBEDDING_BASE_URL;
    const apiKey = config.EMBEDDING_API_KEY || "not-needed";
    // Lazy import avoids loading the OpenAI SDK in paths that never embed.
    this.client = new (class {
      private real: import("@langchain/openai").OpenAIEmbeddings | null = null;
      private async get(): Promise<import("@langchain/openai").OpenAIEmbeddings> {
        if (!this.real) {
          const { OpenAIEmbeddings } = await import("@langchain/openai");
          this.real = new OpenAIEmbeddings({
            model: config.EMBEDDING_MODEL!,
            apiKey,
            batchSize: config.EMBEDDING_BATCH_SIZE,
            timeout: config.EMBEDDING_TIMEOUT_MS,
            maxRetries: 0,
            configuration: baseURL ? { baseURL } : undefined,
          });
        }
        return this.real;
      }
      async embedDocuments(texts: string[]): Promise<number[][]> {
        return (await this.get()).embedDocuments(texts);
      }
      async embedQuery(text: string): Promise<number[]> {
        return (await this.get()).embedQuery(text);
      }
    })();
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return this.client.embedDocuments(texts);
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.client.embedQuery(text);
  }
}

export class OllamaEmbeddingsProvider implements EmbeddingsProvider {
  readonly provider = "ollama" as const;
  readonly model: string;
  private real: import("@langchain/ollama").OllamaEmbeddings | null = null;
  private readonly baseUrl: string;

  constructor(config: AppConfig) {
    if (!config.EMBEDDING_MODEL) {
      throw new AppError(503, API_ERROR_CODES.EMBEDDING_ERROR, "Set EMBEDDING_MODEL for the Ollama embedding provider.");
    }
    this.model = config.EMBEDDING_MODEL;
    this.baseUrl = config.EMBEDDING_BASE_URL || "http://localhost:11434";
  }

  private async getClient(): Promise<import("@langchain/ollama").OllamaEmbeddings> {
    if (!this.real) {
      const { OllamaEmbeddings } = await import("@langchain/ollama");
      this.real = new OllamaEmbeddings({ model: this.model, baseUrl: this.baseUrl });
    }
    return this.real;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return (await this.getClient()).embedDocuments(texts);
  }

  async embedQuery(text: string): Promise<number[]> {
    return (await this.getClient()).embedQuery(text);
  }
}

type FeatureExtractor = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist(): number[][] | number[] }>;

let localPipelinePromise: Promise<FeatureExtractor> | null = null;
let localPipelineModel: string | null = null;

async function getLocalPipeline(model: string): Promise<FeatureExtractor> {
  if (localPipelinePromise && localPipelineModel === model) return localPipelinePromise;
  localPipelineModel = model;
  localPipelinePromise = (async () => {
    const transformers = await import("@huggingface/transformers");
    const createPipeline = transformers.pipeline as unknown as (
      task: string,
      modelId: string,
    ) => Promise<FeatureExtractor>;
    return createPipeline("feature-extraction", model);
  })();
  try {
    return await localPipelinePromise;
  } catch (error) {
    localPipelinePromise = null;
    localPipelineModel = null;
    throw error;
  }
}

/** In-process BGE/E5 embeddings through transformers.js. The model is downloaded lazily on first use. */
export class LocalEmbeddingsProvider implements EmbeddingsProvider {
  readonly provider = "local" as const;
  readonly model: string;

  constructor(config: AppConfig) {
    this.model = config.EMBEDDING_MODEL!;
  }

  private async run(texts: string[]): Promise<number[][]> {
    const extractor = await getLocalPipeline(this.model);
    const output = await extractor(texts, { pooling: "mean", normalize: true });
    const list = output.tolist() as number[][] | number[];
    if (Array.isArray(list[0])) return list as number[][];
    return [list as number[]];
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return this.run(texts);
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.run([text]);
    return vector;
  }
}

export interface EmbeddingFingerprint {
  provider: string;
  model: string;
  dimension: number | null;
}

/**
 * Embedding facade adding prefixes, batching, bounded retries, timeouts and an LRU/TTL cache.
 */
export class EmbeddingService {
  private readonly provider: EmbeddingsProvider | null = null;
  private readonly cache: AsyncTtlCache<string, number[]>;
  private dimension: number | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly logger?: Logger,
    override?: EmbeddingsProvider | null,
  ) {
    if (override !== undefined) {
      this.provider = override;
    } else if (config.embeddingsConfigured) {
      if (config.EMBEDDING_PROVIDER === "openai") this.provider = new OpenAiCompatibleEmbeddingsProvider(config);
      else if (config.EMBEDDING_PROVIDER === "ollama") this.provider = new OllamaEmbeddingsProvider(config);
      else this.provider = new LocalEmbeddingsProvider(config);
    }
    this.cache = new AsyncTtlCache<string, number[]>({
      ttlMs: config.EMBEDDING_CACHE_TTL_SECONDS * 1000,
      maxEntries: 1_000,
    });
  }

  isConfigured(): boolean {
    return Boolean(this.provider);
  }

  getFingerprint(): EmbeddingFingerprint {
    return {
      provider: this.provider?.provider ?? this.config.EMBEDDING_PROVIDER,
      model: this.provider?.model ?? this.config.embeddingsModelResolved,
      dimension: this.dimension,
    };
  }

  getKnownDimension(): number | null {
    return this.dimension;
  }

  private requireProvider(): EmbeddingsProvider {
    if (!this.provider) {
      throw new AppError(
        503,
        API_ERROR_CODES.EMBEDDING_ERROR,
        "Embeddings are not configured. Set EMBEDDING_PROVIDER and EMBEDDING_MODEL (and EMBEDDING_API_KEY / EMBEDDING_BASE_URL when required).",
      );
    }
    return this.provider;
  }

  private cacheKey(prefix: string, text: string): string {
    return `${this.provider?.model ?? "none"}:${prefix}:${sha256(text)}`;
  }

  private async callWithRetry<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return withRetry(
      async () => {
        const signal = AbortSignal.timeout(this.config.EMBEDDING_TIMEOUT_MS);
        try {
          return await operation(signal);
        } catch (error) {
          if (error instanceof AppError) throw error;
          if (isAbortError(error) || signal.aborted) {
            throw upstreamError("The embedding service timed out.", API_ERROR_CODES.EMBEDDING_ERROR, {
              cause: error,
            });
          }
          throw upstreamError("The embedding service request failed.", API_ERROR_CODES.EMBEDDING_ERROR, {
            cause: error,
          });
        }
      },
      {
        retries: 2,
        baseDelayMs: 300,
        maxDelayMs: 2_500,
        onRetry: (error, attempt) =>
          this.logger?.warn(
            { attempt, err: error instanceof Error ? error.message : String(error) },
            "Retrying embedding request",
          ),
      },
    );
  }

  async embedQuery(text: string): Promise<number[]> {
    const provider = this.requireProvider();
    const prefixed = `${this.config.EMBEDDING_QUERY_PREFIX}${text}`;
    const key = this.cacheKey("q", prefixed);
    const vector = await this.cache.getOrLoad(key, () =>
      this.callWithRetry(() => provider.embedQuery(prefixed)),
    );
    if (vector.length > 0) this.dimension = vector.length;
    return vector;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    const provider = this.requireProvider();
    if (texts.length === 0) return [];
    const results: Array<number[] | undefined> = new Array(texts.length);
    const missing: Array<{ index: number; text: string; key: string }> = [];
    for (let index = 0; index < texts.length; index += 1) {
      const prefixed = `${this.config.EMBEDDING_DOCUMENT_PREFIX}${texts[index]}`;
      const key = this.cacheKey("d", prefixed);
      const cached = this.cache.get(key);
      if (cached) results[index] = cached;
      else missing.push({ index, text: prefixed, key });
    }
    for (let start = 0; start < missing.length; start += this.config.EMBEDDING_BATCH_SIZE) {
      const batch = missing.slice(start, start + this.config.EMBEDDING_BATCH_SIZE);
      const vectors = await this.callWithRetry(() => provider.embedDocuments(batch.map((item) => item.text)));
      if (vectors.length !== batch.length) {
        throw new AppError(
          502,
          API_ERROR_CODES.EMBEDDING_ERROR,
          "The embedding service returned an unexpected number of vectors.",
        );
      }
      vectors.forEach((vector, i) => {
        const item = batch[i];
        results[item.index] = vector;
        this.cache.set(item.key, vector);
        if (vector.length > 0) this.dimension = vector.length;
      });
    }
    return results as number[][];
  }

  clearCache(): void {
    this.cache.clear();
  }
}
