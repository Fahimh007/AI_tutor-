import { describe, expect, it, vi } from "vitest";
import { SearchQueryService } from "../../src/services/search/search-query.service.js";
import { SearchResultProcessorService } from "../../src/services/search/search-result-processor.service.js";
import { SafeFetchService } from "../../src/services/search/safe-fetch.service.js";
import { WebSearchService } from "../../src/services/search/web-search.service.js";
import type { RawWebResult } from "../../src/services/search/types.js";
import { FakeSearchProvider, testConfig } from "./helpers.js";

const baseConfig = (overrides: Record<string, string> = {}) =>
  testConfig({
    SEARCH_MAX_RESULTS: "5",
    SEARCH_TIMEOUT_MS: "2000",
    SEARCH_CACHE_TTL_SECONDS: "900",
    SEARCH_FETCH_PAGES: "false",
    ...overrides,
  });

function makeService(
  provider: FakeSearchProvider | null,
  options: { config?: ReturnType<typeof baseConfig>; safeFetch?: SafeFetchService | null } = {},
) {
  const config = options.config ?? baseConfig();
  const processor = new SearchResultProcessorService(config, () => new Date("2026-06-15T00:00:00Z"));
  return new WebSearchService(config, provider, processor, options.safeFetch ?? null);
}

const sample: RawWebResult[] = [
  {
    title: "Quantum computing — MIT News",
    url: "https://news.mit.edu/quantum-computing",
    content: "Researchers describe a new approach to error correction in quantum processors.",
    publishedDate: "2026-05-01",
    score: 0.9,
  },
  {
    title: "Quantum computing - Wikipedia",
    url: "https://en.wikipedia.org/wiki/Quantum_computing",
    content: "Quantum computing uses quantum-mechanical phenomena such as superposition and entanglement.",
    score: 0.8,
  },
];

describe("WebSearchService", () => {
  it("reports not_configured without a provider", async () => {
    const service = makeService(null);
    expect(service.isConfigured()).toBe(false);
    expect(service.getProviderName()).toBe("none");
    const outcome = await service.search("latest quantum news");
    expect(outcome).toMatchObject({ ok: false, results: [], reason: "not_configured", cached: false });
    if (!outcome.ok) expect(outcome.message).toContain("not configured");
  });

  it("returns processed, authority-ranked results and preserves real metadata", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push(sample);
    const service = makeService(provider);
    expect(service.isConfigured()).toBe(true);

    const outcome = await service.search("  latest   quantum computing news  ");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.query).toBe("latest quantum computing news");
    expect(outcome.cached).toBe(false);
    expect(outcome.results.map((result) => result.domain)).toEqual(["news.mit.edu", "en.wikipedia.org"]);
    expect(outcome.results[0]).toMatchObject({
      title: "Quantum computing — MIT News",
      url: "https://news.mit.edu/quantum-computing",
      publishedDate: "2026-05-01",
      providerScore: 0.9,
    });
    expect(provider.queries).toEqual([{ query: "latest quantum computing news", maxResults: 5 }]);
  });

  it("serves repeated queries from cache and deduplicates concurrent identical searches", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push(sample);
    const service = makeService(provider);

    const [first, second] = await Promise.all([service.search("quantum error correction"), service.search("quantum error correction")]);
    expect(first.ok && second.ok).toBe(true);
    const third = await service.search("quantum error correction");
    expect(third.ok && third.cached).toBe(true);
    expect(provider.queries).toHaveLength(1);
  });

  it("retries once after a transient provider failure and succeeds", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push(new Error("temporary outage"), sample);
    const service = makeService(provider);
    const outcome = await service.search("quantum computing");
    expect(outcome.ok).toBe(true);
    expect(provider.queries).toHaveLength(2);
  });

  it("degrades gracefully with provider_error after repeated failures", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push(new Error("down"), new Error("still down"));
    const service = makeService(provider);
    const outcome = await service.search("quantum computing");
    expect(outcome).toMatchObject({ ok: false, results: [], reason: "provider_error", cached: false });
    if (!outcome.ok) expect(outcome.message).toBe("Web search is temporarily unavailable.");
    expect(provider.queries).toHaveLength(2);
  });

  it("returns an empty success when a query sanitizes away or yields no usable results", async () => {
    const provider = new FakeSearchProvider();
    const service = makeService(provider);
    const emptyQuery = await service.search("   ");
    expect(emptyQuery).toMatchObject({ ok: true, results: [], message: "No search query was generated." });
    expect(provider.queries).toHaveLength(0);

    provider.responses.push([{ title: "blocked", url: "https://www.reddit.com/r/x", content: "not allowed" }]);
    const filtered = await service.search("reddit thread");
    expect(filtered).toMatchObject({ ok: true, results: [], message: "No web results matched this query." });
  });

  it("respects a smaller per-call maxResults and passes it to the provider", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push(sample);
    const service = makeService(provider);
    const outcome = await service.search("quantum", { maxResults: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.results).toHaveLength(1);
    expect(provider.queries[0].maxResults).toBe(1);
  });

  it("enriches thin results with safely fetched page text when page fetching is enabled", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push([{ ...sample[0], content: "short snippet", rawContent: null }]);
    const fetchedText = `A detailed explanation of quantum error correction. ${"More details. ".repeat(30)}`;
    const fakeFetch = {
      fetchText: vi.fn(async () => ({ url: sample[0].url, domain: "news.mit.edu", text: fetchedText })),
    } as unknown as SafeFetchService;
    const service = makeService(provider, { config: baseConfig({ SEARCH_FETCH_PAGES: "true" }), safeFetch: fakeFetch });
    const outcome = await service.search("quantum error correction");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(fakeFetch.fetchText).toHaveBeenCalledWith(sample[0].url);
    expect(outcome.results[0].content.length).toBeGreaterThan(200);
    expect(outcome.results[0].title).toBe(sample[0].title);
  });

  it("clearCache forces a fresh provider call", async () => {
    const provider = new FakeSearchProvider();
    provider.responses.push(sample, sample);
    const service = makeService(provider);
    await service.search("quantum");
    service.clearCache();
    const second = await service.search("quantum");
    expect(second.ok && second.cached).toBe(false);
    expect(provider.queries).toHaveLength(2);
  });
});

describe("SearchQueryService integration with analyzer output", () => {
  it("produces one concrete query from analyzer fields", () => {
    const service = new SearchQueryService(testConfig(), () => new Date("2026-01-01T00:00:00Z"));
    expect(service.buildQueries({ searchQuery: "latest room temperature superconductor research", standaloneQuery: "x" }, "x")).toEqual([
      "latest room temperature superconductor research 2026",
    ]);
  });
});
