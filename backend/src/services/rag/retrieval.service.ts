import { API_ERROR_CODES } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError, forbidden } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import { AsyncTtlCache } from "../../utils/cache.js";
import { sha256, isNearDuplicate } from "../../utils/text.js";
import { KnowledgeBaseMetaRepository } from "../../repositories/postgres/knowledge-base-meta.repository.js";
import { DocumentRepository } from "../../repositories/postgres/document.repository.js";
import type { ChromaQueryMatch, ChromaService } from "./chroma.service.js";
import type { EmbeddingService } from "./embedding.service.js";
import { buildKnowledgeFilter, type KnowledgeAccess } from "./retrieval-policy.js";
import type { RerankerServiceLike } from "./reranker.service.js";

export interface RetrievedPassage {
  chunkId: string;
  documentId: string;
  documentName: string;
  pageNumber: number | null;
  sectionTitle: string | null;
  courseId: string | null;
  scope: string;
  subject: string;
  sourceType: string;
  content: string;
  /** Final score used for ordering (cosine similarity, possibly boosted/reranked). */
  score: number;
  similarity: number;
}

export interface RetrievalInput {
  query: string;
  access: KnowledgeAccess;
  selectedCourseId?: string | null;
  topK?: number;
  finalK?: number;
  scoreThreshold?: number;
}

export interface RetrievalOutcome {
  passages: RetrievedPassage[];
  insufficient: boolean;
  candidatesRetrieved: number;
  reranked: boolean;
}

export interface RetrievalServiceLike {
  retrieve(input: RetrievalInput): Promise<RetrievalOutcome>;
}

const metaString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : fallback;
const metaNumber = (value: unknown): number | null => {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export function matchToPassage(match: ChromaQueryMatch, score: number): RetrievedPassage {
  const meta = match.metadata;
  return {
    chunkId: match.id,
    documentId: metaString(meta.documentId),
    documentName: metaString(meta.documentName, "Untitled document"),
    pageNumber: metaNumber(meta.pageNumber),
    sectionTitle: metaString(meta.sectionTitle) || null,
    courseId: metaString(meta.courseId) || null,
    scope: metaString(meta.scope),
    subject: metaString(meta.subject),
    sourceType: metaString(meta.sourceType),
    content: match.document,
    score,
    similarity: match.similarity,
  };
}

/** Drops duplicate IDs and near-identical passages, keeping the highest-scored representative. */
export function dedupePassages(passages: RetrievedPassage[], nearDuplicateThreshold = 0.9): RetrievedPassage[] {
  const sorted = [...passages].sort((a, b) => b.score - a.score);
  const seenIds = new Set<string>();
  const kept: RetrievedPassage[] = [];
  for (const passage of sorted) {
    if (seenIds.has(passage.chunkId)) continue;
    seenIds.add(passage.chunkId);
    const duplicate = kept.some(
      (existing) =>
        (existing.documentId === passage.documentId && existing.content === passage.content) ||
        isNearDuplicate(existing.content, passage.content, nearDuplicateThreshold),
    );
    if (!duplicate) kept.push(passage);
  }
  return kept;
}

export class RetrievalService implements RetrievalServiceLike {
  private readonly cache: AsyncTtlCache<string, RetrievalOutcome>;

  constructor(
    private readonly config: Pick<
      AppConfig,
      "RETRIEVAL_TOP_K" | "RERANK_TOP_K" | "RETRIEVAL_SCORE_THRESHOLD" | "RETRIEVAL_CACHE_TTL_SECONDS"
    >,
    private readonly embeddings: EmbeddingService,
    private readonly chroma: ChromaService,
    private readonly reranker: RerankerServiceLike,
    private readonly documents: DocumentRepository,
    private readonly kbMeta: KnowledgeBaseMetaRepository,
    private readonly logger?: Logger,
  ) {
    this.cache = new AsyncTtlCache<string, RetrievalOutcome>({
      ttlMs: config.RETRIEVAL_CACHE_TTL_SECONDS * 1000,
      maxEntries: 200,
    });
  }

  clearCache(): void {
    this.cache.clear();
  }

  async hasAccessibleDocuments(access: KnowledgeAccess, selectedCourseId?: string | null): Promise<boolean> {
    const ids = await this.documents.listAccessibleReadyDocumentIds(access);
    if (ids.length === 0) return false;
    if (!selectedCourseId) return true;
    // The selected course is always accessible (validated upstream), and global docs might exist,
    // so simply confirm there is at least one ready doc when a course is selected.
    return true;
  }

  /** Verifies the active embedding configuration matches the stored knowledge-base fingerprint. */
  async assertEmbeddingCompatible(vectorDimension?: number): Promise<void> {
    const fingerprint = this.embeddings.getFingerprint();
    const meta = await this.kbMeta.get();
    if (!meta) return;
    if (meta.embeddingProvider !== fingerprint.provider || meta.embeddingModel !== fingerprint.model) {
      throw new AppError(
        409,
        API_ERROR_CODES.EMBEDDING_MISMATCH,
        `The knowledge base was indexed with ${meta.embeddingProvider}/${meta.embeddingModel}, but the server is now configured for ${fingerprint.provider}/${fingerprint.model}. Re-index the documents with the current embedding model before searching.`,
      );
    }
    const expectedDimension = meta.embeddingDimension;
    if (expectedDimension && vectorDimension && expectedDimension !== vectorDimension) {
      throw new AppError(
        409,
        API_ERROR_CODES.EMBEDDING_MISMATCH,
        `Embedding dimension mismatch: the knowledge base expects ${expectedDimension} but the current model returned ${vectorDimension}. Re-index the documents with the current embedding model.`,
      );
    }
  }

  async retrieve(input: RetrievalInput): Promise<RetrievalOutcome> {
    const access = input.access;
    if (
      input.selectedCourseId &&
      !access.isAdmin &&
      !access.accessibleCourseIds.includes(input.selectedCourseId)
    ) {
      throw forbidden("You are not enrolled in the selected course.");
    }
    const accessibleIds = await this.documents.listAccessibleReadyDocumentIds(access);
    if (accessibleIds.length === 0) {
      return { passages: [], insufficient: true, candidatesRetrieved: 0, reranked: false };
    }

    const fingerprint = this.embeddings.getFingerprint();
    const meta = await this.kbMeta.get();
    if (
      meta &&
      (meta.embeddingProvider !== fingerprint.provider || meta.embeddingModel !== fingerprint.model)
    ) {
      await this.assertEmbeddingCompatible();
    }

    const topK = input.topK ?? this.config.RETRIEVAL_TOP_K;
    const finalK = input.finalK ?? this.config.RERANK_TOP_K;
    const threshold = input.scoreThreshold ?? this.config.RETRIEVAL_SCORE_THRESHOLD;
    const cacheKey = sha256(
      JSON.stringify({
        q: input.query,
        u: access.userId,
        c: input.selectedCourseId ?? null,
        courses: [...access.accessibleCourseIds].sort(),
        docs: [...accessibleIds].sort(),
        topK,
        finalK,
        threshold,
        fp: `${fingerprint.provider}/${fingerprint.model}`,
        r: this.config.RERANK_TOP_K,
      }),
    );

    return this.cache.getOrLoad(cacheKey, async () => {
      const queryVector = await this.embeddings.embedQuery(input.query);
      if (queryVector.length === 0) {
        throw new AppError(502, API_ERROR_CODES.EMBEDDING_ERROR, "The embedding service returned an empty vector.");
      }
      await this.assertEmbeddingCompatible(queryVector.length);
      const where = buildKnowledgeFilter(access, input.selectedCourseId);
      const matches = await this.chroma.query(queryVector, {
        topK,
        where,
        allowedDocumentIds: new Set(accessibleIds),
      });
      const eligible = matches.filter((match) => Number.isFinite(match.similarity) && match.similarity >= threshold);
      // Prioritize documents that belong to the selected course over global/personal material.
      const boosted = eligible.map((match) => {
        const isSelectedCourseDoc =
          Boolean(input.selectedCourseId) &&
          metaString(match.metadata.scope) === "course" &&
          metaString(match.metadata.courseId) === input.selectedCourseId;
        const score = match.similarity + (isSelectedCourseDoc ? 0.04 : 0);
        return matchToPassage(match, score);
      });
      const deduped = dedupePassages(boosted);
      const rerankCandidates = deduped.slice(0, Math.max(topK, finalK)).map((passage, index) => ({
        id: `${passage.chunkId}#${index}`,
        title: passage.documentName,
        sectionTitle: passage.sectionTitle,
        content: passage.content,
        passage,
      }));
      const { items, reranked } = await this.reranker.rerank(input.query, rerankCandidates, { topK: finalK });
      const passages = items.slice(0, finalK).map((item) => item.passage);
      return {
        passages,
        insufficient: passages.length === 0,
        candidatesRetrieved: matches.length,
        reranked,
      };
    });
  }
}
