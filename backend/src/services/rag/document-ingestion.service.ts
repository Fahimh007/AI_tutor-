import fs from "node:fs/promises";
import path from "node:path";
import { API_ERROR_CODES, type SourceType } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import { DocumentRepository } from "../../repositories/postgres/document.repository.js";
import { KnowledgeBaseMetaRepository } from "../../repositories/postgres/knowledge-base-meta.repository.js";
import type { DocumentRecord } from "../../repositories/types.js";
import type { ChromaService, ChromaMetadata } from "./chroma.service.js";
import type { ChunkingService } from "./chunking.service.js";
import type { DocumentParserService } from "./document-parser.service.js";
import type { EmbeddingService } from "./embedding.service.js";

export interface IngestionResult {
  documentId: string;
  chunkCount: number;
  pageCount: number;
}

/**
 * Turns a stored source file into embedded, searchable chunks:
 * read file -> parse -> section-aware chunk -> embed -> replace Chroma vectors -> mark ready.
 * Re-running is idempotent: vectors for the document are removed before new ones are added.
 */
export class DocumentIngestionService {
  constructor(
    private readonly config: Pick<AppConfig, "uploadDirAbs" | "CHUNK_SIZE_TOKENS" | "CHUNK_OVERLAP_TOKENS">,
    private readonly documents: DocumentRepository,
    private readonly kbMeta: KnowledgeBaseMetaRepository,
    private readonly parser: DocumentParserService,
    private readonly chunking: ChunkingService,
    private readonly embeddings: EmbeddingService,
    private readonly chroma: ChromaService,
    private readonly logger?: Logger,
  ) {}

  /** Checks that the configured embedding provider matches the existing knowledge base. */
  async assertEmbeddingCompatibleWithKnowledgeBase(): Promise<void> {
    const fingerprint = this.embeddings.getFingerprint();
    const meta = await this.kbMeta.get();
    if (meta && (meta.embeddingProvider !== fingerprint.provider || meta.embeddingModel !== fingerprint.model)) {
      throw new AppError(
        409,
        API_ERROR_CODES.EMBEDDING_MISMATCH,
        `The knowledge base is indexed with ${meta.embeddingProvider}/${meta.embeddingModel}, but the server is configured for ${fingerprint.provider}/${fingerprint.model}. Switch the embedding configuration back and reindex documents to migrate.`,
      );
    }
  }

  async processDocument(documentId: string): Promise<IngestionResult> {
    const document = await this.documents.findById(documentId);
    if (!document) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Document no longer exists.");
    if (!document.storedFilename) {
      throw new AppError(422, "DOCUMENT_FILE_MISSING", "The uploaded file is no longer available on disk.");
    }
    await this.documents.markProcessing(documentId);
    await this.assertEmbeddingCompatibleWithKnowledgeBase();

    const filePath = path.join(this.config.uploadDirAbs, path.basename(document.storedFilename));
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(filePath);
    } catch (error) {
      throw new AppError(422, "DOCUMENT_FILE_MISSING", "The uploaded file could not be read from storage.", {
        cause: error,
      });
    }

    const parsed = await this.parser.parse(buffer, document.extension);
    const chunks = await this.chunking.chunkDocument(parsed);
    const vectors = await this.embeddings.embedDocuments(chunks.map((chunk) => chunk.content));
    const dimension = vectors[0]?.length ?? 0;
    if (dimension === 0 || vectors.length !== chunks.length) {
      throw new AppError(502, API_ERROR_CODES.EMBEDDING_ERROR, "Embedding generation returned incomplete vectors.");
    }
    const meta = await this.kbMeta.get();
    if (meta?.embeddingDimension && meta.embeddingDimension !== dimension) {
      throw new AppError(
        409,
        API_ERROR_CODES.EMBEDDING_MISMATCH,
        `Embedding dimension mismatch: knowledge base expects ${meta.embeddingDimension}, current model returned ${dimension}. Reindex required.`,
      );
    }
    const fingerprint = this.embeddings.getFingerprint();
    const uploadedAt = new Date().toISOString();
    const chromaChunks = chunks.map((chunk, index) => ({
      id: `${document.id}:${chunk.index}`,
      embedding: vectors[index],
      document: chunk.content,
      metadata: this.buildChunkMetadata(document, chunk, fingerprint.provider, fingerprint.model, uploadedAt),
    }));

    // Replace any previous vectors for this document (reindex / retry idempotency).
    await this.chroma.deleteByDocument(document.id);
    await this.chroma.addChunks(chromaChunks);
    await this.documents.update(document.id, {
      embeddingProvider: fingerprint.provider,
      embeddingModel: fingerprint.model,
      embeddingDimension: dimension,
    });
    await this.documents.markReady(document.id, {
      chunkCount: chunks.length,
      pageCount: parsed.pageCount,
      embeddingProvider: fingerprint.provider,
      embeddingModel: fingerprint.model,
      embeddingDimension: dimension,
    });
    await this.kbMeta.upsert({
      embeddingProvider: fingerprint.provider,
      embeddingModel: fingerprint.model,
      embeddingDimension: dimension,
      chunkSizeTokens: this.config.CHUNK_SIZE_TOKENS,
      chunkOverlapTokens: this.config.CHUNK_OVERLAP_TOKENS,
    });
    this.logger?.info(
      { documentId: document.id, chunks: chunks.length, pages: parsed.pageCount, dimension },
      "Document ingested",
    );
    return { documentId: document.id, chunkCount: chunks.length, pageCount: parsed.pageCount };
  }

  /** Metadata fields mirrored into Chroma so filtering and source display need no extra joins. */
  buildChunkMetadata(
    document: DocumentRecord,
    chunk: { index: number; pageNumber: number | null; sectionTitle: string; tokenCount: number },
    embeddingProvider: string,
    embeddingModel: string,
    uploadedAt: string,
  ): ChromaMetadata {
    return {
      documentId: document.id,
      documentName: document.title,
      scope: document.scope,
      courseId: document.courseId ?? "",
      ownerId: document.ownerId,
      classId: document.classId,
      subject: document.subject,
      topic: document.topic,
      sourceType: document.sourceType satisfies SourceType,
      pageNumber: chunk.pageNumber ?? 0,
      sectionTitle: chunk.sectionTitle,
      chunkIndex: chunk.index,
      tokenCount: chunk.tokenCount,
      uploadedBy: document.uploadedBy,
      uploadedAt,
      embeddingProvider,
      embeddingModel,
    };
  }
}
