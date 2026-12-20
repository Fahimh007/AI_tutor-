import { ChromaClient, type Collection, type Metadata, type Where } from "chromadb";
import { API_ERROR_CODES } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";

export type ChromaMetadata = Record<string, string | number | boolean>;

export interface ChromaChunkInput {
  id: string;
  embedding: number[];
  document: string;
  metadata: ChromaMetadata;
}

export interface ChromaQueryMatch {
  id: string;
  document: string;
  metadata: ChromaMetadata;
  distance: number;
  /** Cosine similarity derived as 1 - distance (collection uses cosine space). */
  similarity: number;
}

export interface ChromaQueryOptions {
  topK: number;
  where?: Where;
  /** Optional post-filter applied server-side after the vector query (defense in depth). */
  allowedDocumentIds?: Set<string>;
}

const ADD_BATCH_SIZE = 100;

function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export function parseChromaClientArgs(url: string): { host: string; port: number; ssl: boolean } {
  try {
    const parsed = new URL(url);
    const ssl = parsed.protocol === "https:";
    return {
      host: parsed.hostname || "localhost",
      port: parsed.port ? Number(parsed.port) : ssl ? 443 : 8000,
      ssl,
    };
  } catch {
    return { host: "localhost", port: 8000, ssl: false };
  }
}

/**
 * Thin, timeout-guarded wrapper around the ChromaDB JS client.
 * All vectors are supplied by our EmbeddingService; Chroma's default embedding function is disabled.
 */
export class ChromaService {
  private readonly client: ChromaClient;
  private collectionPromise: Promise<Collection> | null = null;

  constructor(
    private readonly config: Pick<AppConfig, "CHROMA_URL" | "CHROMA_COLLECTION">,
    private readonly logger?: Logger,
    clientOverride?: ChromaClient,
  ) {
    this.client =
      clientOverride ?? new ChromaClient(parseChromaClientArgs(config.CHROMA_URL));
  }

  private unavailable(message: string, cause?: unknown): AppError {
    return new AppError(503, API_ERROR_CODES.KNOWLEDGE_BASE_UNAVAILABLE, message, {
      retryable: true,
      cause,
    });
  }

  async getCollection(): Promise<Collection> {
    if (!this.collectionPromise) {
      this.collectionPromise = (async () => {
        const collection = await raceWithTimeout(
          this.client.getOrCreateCollection({
            name: this.config.CHROMA_COLLECTION,
            configuration: { hnsw: { space: "cosine" } },
            embeddingFunction: null,
          }),
          15_000,
          "Chroma getOrCreateCollection",
        );
        this.logger?.info({ collection: this.config.CHROMA_COLLECTION }, "Chroma collection ready");
        return collection;
      })();
      this.collectionPromise.catch(() => {
        this.collectionPromise = null;
      });
    }
    return this.collectionPromise;
  }

  async heartbeat(): Promise<number> {
    return raceWithTimeout(this.client.heartbeat(), 3_000, "Chroma heartbeat");
  }

  async health(): Promise<{ ok: boolean; collection: string; chunks: number | null; error?: string }> {
    try {
      await this.heartbeat();
      const collection = await this.getCollection();
      const chunks = await raceWithTimeout(collection.count(), 5_000, "Chroma count");
      return { ok: true, collection: this.config.CHROMA_COLLECTION, chunks };
    } catch (error) {
      return {
        ok: false,
        collection: this.config.CHROMA_COLLECTION,
        chunks: null,
        error: error instanceof Error ? error.message : "Chroma is unavailable",
      };
    }
  }

  async addChunks(chunks: ChromaChunkInput[]): Promise<void> {
    if (chunks.length === 0) return;
    try {
      const collection = await this.getCollection();
      for (let start = 0; start < chunks.length; start += ADD_BATCH_SIZE) {
        const batch = chunks.slice(start, start + ADD_BATCH_SIZE);
        await raceWithTimeout(
          collection.add({
            ids: batch.map((chunk) => chunk.id),
            embeddings: batch.map((chunk) => chunk.embedding),
            documents: batch.map((chunk) => chunk.document),
            metadatas: batch.map((chunk) => chunk.metadata as Metadata),
          }),
          60_000,
          "Chroma add",
        );
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.unavailable("Could not store document chunks in the knowledge base.", error);
    }
  }

  async deleteByDocument(documentId: string): Promise<void> {
    try {
      const collection = await this.getCollection();
      await raceWithTimeout(
        collection.delete({ where: { documentId } as Where }),
        20_000,
        "Chroma delete",
      );
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.unavailable("Could not remove document chunks from the knowledge base.", error);
    }
  }

  async query(embedding: number[], options: ChromaQueryOptions): Promise<ChromaQueryMatch[]> {
    try {
      const collection = await this.getCollection();
      const result = await raceWithTimeout(
        collection.query({
          queryEmbeddings: [embedding],
          nResults: Math.max(1, options.topK),
          where: options.where,
          include: ["documents", "metadatas", "distances"],
        }),
        20_000,
        "Chroma query",
      );
      const ids = result.ids?.[0] ?? [];
      const documents = result.documents?.[0] ?? [];
      const metadatas = result.metadatas?.[0] ?? [];
      const distances = result.distances?.[0] ?? [];
      const matches: ChromaQueryMatch[] = [];
      for (let i = 0; i < ids.length; i += 1) {
        const metadata = (metadatas[i] ?? {}) as ChromaMetadata;
        if (options.allowedDocumentIds && !options.allowedDocumentIds.has(String(metadata.documentId ?? ""))) {
          continue;
        }
        const distance = Number(distances[i] ?? 1);
        matches.push({
          id: ids[i],
          document: documents[i] ?? "",
          metadata,
          distance,
          similarity: 1 - distance,
        });
      }
      return matches;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.unavailable("The knowledge base is temporarily unavailable.", error);
    }
  }

  /** Merges metadata fields onto every chunk that belongs to a document. */
  async updateDocumentMetadata(documentId: string, patch: Record<string, string | number>): Promise<number> {
    try {
      const collection = await this.getCollection();
      const existing = await raceWithTimeout(
        collection.get({ where: { documentId } as Where, include: ["metadatas"] }),
        20_000,
        "Chroma get",
      );
      const ids = existing.ids ?? [];
      if (ids.length === 0) return 0;
      const metadatas = (existing.metadatas ?? []).map((meta) => ({
        ...((meta ?? {}) as Record<string, string | number | boolean>),
        ...patch,
      }));
      for (let start = 0; start < ids.length; start += ADD_BATCH_SIZE) {
        await raceWithTimeout(
          collection.update({
            ids: ids.slice(start, start + ADD_BATCH_SIZE),
            metadatas: metadatas.slice(start, start + ADD_BATCH_SIZE) as Metadata[],
          }),
          30_000,
          "Chroma update",
        );
      }
      return ids.length;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.unavailable("Could not update document metadata in the knowledge base.", error);
    }
  }
}
