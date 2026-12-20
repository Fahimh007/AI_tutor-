import { describe, expect, it } from "vitest";
import { AppError } from "../../src/utils/errors.js";
import { EmbeddingService, type EmbeddingsProvider } from "../../src/services/rag/embedding.service.js";
import { LlmService } from "../../src/services/ai/llm.service.js";
import {
  LlmRerankerService,
  NoopRerankerService,
  createReranker,
  type RerankCandidate,
} from "../../src/services/rag/reranker.service.js";
import { dedupePassages, matchToPassage } from "../../src/services/rag/retrieval.service.js";
import type { RetrievedPassage } from "../../src/services/rag/retrieval.service.js";
import { FakeChatModel, FakeEmbeddingsProvider, testConfig } from "./helpers.js";

describe("EmbeddingService", () => {
  it("applies query/document prefixes and caches identical inputs", async () => {
    const provider = new FakeEmbeddingsProvider();
    const service = new EmbeddingService(
      testConfig({
        EMBEDDING_PROVIDER: "local",
        EMBEDDING_MODEL: "test-embed",
        EMBEDDING_QUERY_PREFIX: "query: ",
        EMBEDDING_DOCUMENT_PREFIX: "passage: ",
        EMBEDDING_BATCH_SIZE: "2",
      }),
      undefined,
      provider,
    );
    expect(service.isConfigured()).toBe(true);
    expect(service.getFingerprint()).toEqual({ provider: "local", model: "fake-embed", dimension: null });

    const query = await service.embedQuery("newton's law");
    expect(query).toHaveLength(8);
    expect(provider.calls[0]).toEqual({ kind: "query", texts: ["query: newton's law"] });
    await service.embedQuery("newton's law");
    expect(provider.calls).toHaveLength(1); // cached

    const docs = await service.embedDocuments(["a", "b", "c"]);
    expect(docs).toHaveLength(3);
    expect(provider.calls.slice(1).map((call) => call.texts)).toEqual([["passage: a", "passage: b"], ["passage: c"]]);
    expect(service.getFingerprint().dimension).toBe(8);
    expect(service.getKnownDimension()).toBe(8);

    // Partially cached batch only sends the missing document.
    const again = await service.embedDocuments(["a", "d"]);
    expect(again).toHaveLength(2);
    expect(provider.calls.at(-1)).toEqual({ kind: "documents", texts: ["passage: d"] });
    expect(await service.embedDocuments([])).toEqual([]);
  });

  it("retries transient failures and reports a safe EMBEDDING_ERROR when retries run out", async () => {
    const provider = new FakeEmbeddingsProvider();
    provider.failTimes = 1;
    const service = new EmbeddingService(testConfig({ EMBEDDING_PROVIDER: "local", EMBEDDING_MODEL: "m" }), undefined, provider);
    const vector = await service.embedQuery("retry me");
    expect(vector).toHaveLength(8);
    expect(provider.calls).toHaveLength(2);

    provider.failTimes = 10;
    await expect(service.embedQuery("always fails")).rejects.toMatchObject({ status: 502, code: "EMBEDDING_ERROR" });
  });

  it("reports an unexpected vector count and missing configuration", async () => {
    const shortProvider: EmbeddingsProvider = {
      provider: "local",
      model: "m",
      embedDocuments: async () => [[1, 2]],
      embedQuery: async () => [1, 2],
    };
    const service = new EmbeddingService(testConfig({ EMBEDDING_PROVIDER: "local", EMBEDDING_MODEL: "m" }), undefined, shortProvider);
    await expect(service.embedDocuments(["a", "b"])).rejects.toMatchObject({ status: 502, code: "EMBEDDING_ERROR" });

    const unconfigured = new EmbeddingService(testConfig({ EMBEDDING_PROVIDER: "local" }), undefined, null);
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.embedQuery("x")).rejects.toMatchObject({ status: 503, code: "EMBEDDING_ERROR" });
  });
});

describe("rerankers", () => {
  const candidates: RerankCandidate[] = [
    { id: "c0", title: "Doc A", sectionTitle: null, content: "Friction opposes motion." },
    { id: "c1", title: "Doc B", sectionTitle: "Newton", content: "Force equals mass times acceleration." },
    { id: "c2", title: "Doc C", sectionTitle: null, content: "Photosynthesis in plants." },
  ];

  function llmWith(output: string) {
    const config = testConfig();
    const adapter = new FakeChatModel({ invoke: () => ({ content: output }) });
    return new LlmService(config, undefined, adapter);
  }

  it("NoopRerankerService preserves order and truncates to topK", async () => {
    const result = await new NoopRerankerService().rerank("force", candidates, { topK: 2 });
    expect(result.reranked).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(["c0", "c1"]);
  });

  it("LlmRerankerService reorders by the returned indices, de-duplicates and keeps unranked items as fallback", async () => {
    const ranked = await new LlmRerankerService(llmWith("[1, 1, 0]")).rerank("force", candidates, { topK: 3 });
    expect(ranked.reranked).toBe(true);
    expect(ranked.items.map((item) => item.id)).toEqual(["c1", "c0", "c2"]);

    const limited = await new LlmRerankerService(llmWith("```json\n{\"ranking\": [2]}\n```")).rerank("force", candidates, { topK: 2 });
    expect(limited.items.map((item) => item.id)).toEqual(["c2", "c0"]);

    const ignoreOutOfRange = await new LlmRerankerService(llmWith('{"indices": [9, -1, 1]}')).rerank("force", candidates, { topK: 2 });
    expect(ignoreOutOfRange.items.map((item) => item.id)).toEqual(["c1", "c0"]);
  });

  it("LlmRerankerService falls back to original order on invalid output, errors or unconfigured LLM", async () => {
    const invalid = await new LlmRerankerService(llmWith("no json here")).rerank("force", candidates, { topK: 2 });
    expect(invalid).toEqual({ items: [candidates[0], candidates[1]], reranked: false });

    const invalidShape = await new LlmRerankerService(llmWith('["a", "b"]')).rerank("force", candidates, { topK: 2 });
    expect(invalidShape.reranked).toBe(false);

    const throwingConfig = testConfig({ RERANK_PROVIDER: "llm" });
    const throwingAdapter = new FakeChatModel({
      invoke: () => {
        throw new Error("model down");
      },
    });
    const throwing = new LlmRerankerService(new LlmService(throwingConfig, undefined, throwingAdapter));
    expect((await throwing.rerank("force", candidates, { topK: 2 })).reranked).toBe(false);

    const unconfigured = new LlmRerankerService(new LlmService(testConfig()));
    expect((await unconfigured.rerank("force", candidates, { topK: 2 })).reranked).toBe(false);

    const single = await new LlmRerankerService(llmWith("[0]")).rerank("force", [candidates[0]], { topK: 1 });
    expect(single.reranked).toBe(false);
  });

  it("createReranker selects the implementation from config", () => {
    const llm = new LlmService(testConfig());
    expect(createReranker({ RERANK_PROVIDER: "none" }, llm)).toBeInstanceOf(NoopRerankerService);
    expect(createReranker({ RERANK_PROVIDER: "llm" }, llm)).toBeInstanceOf(LlmRerankerService);
  });
});

describe("retrieval helpers", () => {
  const passage = (overrides: Partial<RetrievedPassage>): RetrievedPassage => ({
    chunkId: "c1",
    documentId: "doc-1",
    documentName: "Notes",
    pageNumber: 1,
    sectionTitle: null,
    courseId: null,
    scope: "course",
    subject: "Physics",
    sourceType: "lecture_notes",
    content: "Force equals mass times acceleration and is measured in newtons.",
    score: 0.9,
    similarity: 0.9,
    ...overrides,
  });

  it("matchToPassage maps Chroma metadata defensively", () => {
    const mapped = matchToPassage(
      {
        id: "doc-1:3",
        document: "Some chunk text",
        metadata: {
          documentId: "doc-1",
          documentName: "Physics Notes",
          pageNumber: 4,
          sectionTitle: "Dynamics",
          courseId: "course-1",
          scope: "course",
          subject: "Physics",
          sourceType: "textbook",
        },
        distance: 0.2,
        similarity: 0.8,
      },
      0.84,
    );
    expect(mapped).toMatchObject({
      chunkId: "doc-1:3",
      documentId: "doc-1",
      documentName: "Physics Notes",
      pageNumber: 4,
      sectionTitle: "Dynamics",
      score: 0.84,
      similarity: 0.8,
    });
    const sparse = matchToPassage({ id: "x", document: "t", metadata: { pageNumber: 0, sectionTitle: "" }, distance: 2, similarity: -1 }, -1);
    expect(sparse.documentName).toBe("Untitled document");
    expect(sparse.pageNumber).toBeNull();
    expect(sparse.sectionTitle).toBeNull();
    expect(sparse.courseId).toBeNull();
  });

  it("dedupePassages drops duplicate ids, identical text and near-identical passages, keeping best scores first", () => {
    const original = passage({ chunkId: "a", score: 0.95 });
    const duplicateId = passage({ chunkId: "a", score: 0.5, content: "different text entirely for this chunk" });
    const sameDocSameText = passage({ chunkId: "b", documentId: "doc-1", score: 0.9 });
    const nearDuplicate = passage({
      chunkId: "c",
      documentId: "doc-2",
      score: 0.85,
      content: "Force equals mass times acceleration and is measured in newtons!",
    });
    const distinct = passage({
      chunkId: "d",
      documentId: "doc-3",
      score: 0.7,
      content: "Photosynthesis converts light energy into chemical energy inside chloroplasts.",
    });

    const deduped = dedupePassages([distinct, nearDuplicate, sameDocSameText, duplicateId, original]);
    expect(deduped.map((item) => item.chunkId)).toEqual(["a", "d"]);
    expect(deduped[0].score).toBe(0.95);
  });
});

describe("AppError sanity", () => {
  it("keeps status, code and retryable flags", () => {
    const error = new AppError(429, "RATE_LIMITED", "slow down", { retryable: true, details: { a: 1 } });
    expect(error).toMatchObject({ status: 429, code: "RATE_LIMITED", retryable: true, details: { a: 1 } });
  });
});
