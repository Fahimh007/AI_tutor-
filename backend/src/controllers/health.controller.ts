import type { Request, Response } from "express";
import type { AppContainer } from "../container.js";

export class HealthController {
  constructor(private readonly container: AppContainer) {}

  /** GET /api/health — public liveness/readiness summary with no sensitive details. */
  health = async (_req: Request, res: Response): Promise<void> => {
    const started = Date.now();
    let dbOk = false;
    let dbError: string | undefined;
    try {
      await this.container.pool.query("SELECT 1");
      dbOk = true;
    } catch (error) {
      dbError = error instanceof Error ? error.message : "Database unavailable";
    }
    const chroma = await this.container.chromaService.health();
    const { config } = this.container;
    const status = dbOk && chroma.ok ? "ok" : dbOk ? "degraded" : "unavailable";
    res.status(dbOk ? 200 : 503).json({
      status,
      timestamp: new Date().toISOString(),
      db: { ok: dbOk, latencyMs: Date.now() - started, ...(dbError && !dbOk ? { error: "unreachable" } : {}) },
      chroma: { ok: chroma.ok },
      llmConfigured: config.llmConfigured,
      embeddingsConfigured: config.embeddingsConfigured,
      searchConfigured: config.searchConfigured,
    });
  };

  /** GET /api/knowledge-base/health — detailed RAG health for the Library page. */
  knowledgeBaseHealth = async (_req: Request, res: Response): Promise<void> => {
    const { config, embeddingService, chromaService, repos, webSearchService } = this.container;
    const [chroma, meta, readyStats, jobs] = await Promise.all([
      chromaService.health(),
      repos.kbMeta.get(),
      repos.documents.getReadyStats(),
      repos.jobs.countByStatus(),
    ]);
    const fingerprint = embeddingService.getFingerprint();
    const embeddingsConfigured = embeddingService.isConfigured();
    const compatible =
      !meta ||
      (meta.embeddingProvider === fingerprint.provider &&
        meta.embeddingModel === fingerprint.model &&
        (!meta.embeddingDimension || !fingerprint.dimension || meta.embeddingDimension === fingerprint.dimension));
    const ok = chroma.ok && embeddingsConfigured && compatible;
    let message = "Knowledge base is healthy.";
    if (!chroma.ok) message = "The vector database (ChromaDB) is not reachable.";
    else if (!embeddingsConfigured) message = "Embeddings are not configured on the server.";
    else if (!compatible)
      message =
        "The embedding model changed since documents were indexed. Reindex all documents with the current model.";
    else if (!meta && readyStats.readyDocuments === 0) message = "The knowledge base is empty. Upload a document to get started.";
    res.json({
      ok,
      message,
      chroma: {
        ok: chroma.ok,
        collection: chroma.collection,
        chunkCount: chroma.chunks,
        ...(chroma.ok ? {} : { error: "ChromaDB is unreachable" }),
      },
      embeddings: {
        configured: embeddingsConfigured,
        provider: fingerprint.provider,
        model: fingerprint.model,
        dimension: fingerprint.dimension ?? meta?.embeddingDimension ?? null,
        prefixConfigured: Boolean(config.EMBEDDING_DOCUMENT_PREFIX || config.EMBEDDING_QUERY_PREFIX),
      },
      knowledgeBase: {
        compatible,
        readyDocuments: readyStats.readyDocuments,
        indexedChunks: readyStats.indexedChunks,
        indexing: meta
          ? {
              provider: meta.embeddingProvider,
              model: meta.embeddingModel,
              dimension: meta.embeddingDimension,
              chunkSizeTokens: meta.chunkSizeTokens,
              chunkOverlapTokens: meta.chunkOverlapTokens,
              updatedAt: meta.updatedAt,
            }
          : null,
      },
      ingestion: {
        queued: jobs.queued ?? 0,
        processing: jobs.processing ?? 0,
        ready: jobs.ready ?? 0,
        failed: jobs.failed ?? 0,
      },
      webSearch: {
        configured: webSearchService.isConfigured(),
        provider: webSearchService.getProviderName(),
      },
    });
  };
}
