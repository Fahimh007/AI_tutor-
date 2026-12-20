import type { AppConfig } from "../../config/env.js";
import { AsyncTtlCache } from "../../utils/cache.js";
import type { Logger } from "../../utils/logger.js";
import { withRetry } from "../../utils/retry.js";
import { sha256 } from "../../utils/text.js";
import type { SearchProvider } from "./providers.js";
import { sanitizeSearchQuery } from "./search-query.service.js";
import type { SearchResultProcessorService } from "./search-result-processor.service.js";
import type { SafeFetchService } from "./safe-fetch.service.js";
import type { ProcessedWebResult } from "./types.js";

export type WebSearchOutcome =
  | { ok: true; results: ProcessedWebResult[]; query: string; cached: boolean; message?: string }
  | {
      ok: false;
      results: [];
      query: string;
      cached: false;
      reason: "not_configured" | "provider_error";
      message: string;
    };

export interface WebSearchServiceLike {
  isConfigured(): boolean;
  search(query: string, options?: { maxResults?: number; signal?: AbortSignal }): Promise<WebSearchOutcome>;
}

/**
 * Provider-agnostic web search facade with caching, in-flight de-duplication, timeouts,
 * one bounded retry with backoff, result processing and optional SSRF-safe page enrichment.
 * Failures are always returned as structured outcomes so the tutor workflow can degrade gracefully.
 */
export class WebSearchService implements WebSearchServiceLike {
  private readonly cache: AsyncTtlCache<string, WebSearchOutcome>;
  private readonly fetchPages: boolean;
  private readonly maxResults: number;

  constructor(
    private readonly config: Pick<
      AppConfig,
      "SEARCH_MAX_RESULTS" | "SEARCH_TIMEOUT_MS" | "SEARCH_CACHE_TTL_SECONDS" | "SEARCH_FETCH_PAGES"
    >,
    private readonly provider: SearchProvider | null,
    private readonly processor: SearchResultProcessorService,
    private readonly safeFetch: SafeFetchService | null,
    private readonly logger?: Logger,
  ) {
    this.cache = new AsyncTtlCache<string, WebSearchOutcome>({
      ttlMs: config.SEARCH_CACHE_TTL_SECONDS * 1000,
      maxEntries: 200,
    });
    this.fetchPages = config.SEARCH_FETCH_PAGES;
    this.maxResults = config.SEARCH_MAX_RESULTS;
  }

  isConfigured(): boolean {
    return Boolean(this.provider);
  }

  getProviderName(): string {
    return this.provider?.name ?? "none";
  }

  clearCache(): void {
    this.cache.clear();
  }

  async search(query: string, options: { maxResults?: number; signal?: AbortSignal } = {}): Promise<WebSearchOutcome> {
    const cleaned = sanitizeSearchQuery(query);
    if (!this.provider) {
      return {
        ok: false,
        results: [],
        query: cleaned,
        cached: false,
        reason: "not_configured",
        message: "Live web search is not configured for this server.",
      };
    }
    if (!cleaned) {
      return { ok: true, results: [], query: cleaned, cached: false, message: "No search query was generated." };
    }
    const maxResults = Math.min(this.maxResults, options.maxResults ?? this.maxResults);
    const key = sha256(`${this.provider.name}:${maxResults}:${cleaned}`);
    const cached = this.cache.get(key);
    if (cached) return { ...cached, cached: true } as WebSearchOutcome;

    try {
      const outcome = await this.cache.getOrLoad(key, () => this.runSearch(cleaned, maxResults, options.signal));
      return outcome;
    } catch (error) {
      // runSearch never throws for provider errors, but guard against unexpected failures.
      this.logger?.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "Unexpected web search failure",
      );
      return {
        ok: false,
        results: [],
        query: cleaned,
        cached: false,
        reason: "provider_error",
        message: "Web search is temporarily unavailable.",
      };
    }
  }

  private async runSearch(query: string, maxResults: number, externalSignal?: AbortSignal): Promise<WebSearchOutcome> {
    const provider = this.provider!;
    try {
      const raw = await withRetry(
        async () => {
          const timeout = AbortSignal.timeout(this.config.SEARCH_TIMEOUT_MS);
          const signal = externalSignal ? AbortSignal.any([externalSignal, timeout]) : timeout;
          return provider.search(query, { maxResults, signal });
        },
        {
          retries: 1,
          baseDelayMs: 350,
          maxDelayMs: 1_000,
          onRetry: (error, attempt) =>
            this.logger?.warn(
              { provider: provider.name, attempt, err: error instanceof Error ? error.message : String(error) },
              "Retrying web search after provider failure",
            ),
        },
      );
      let results = this.processor.process(raw, { maxResults });
      if (results.length === 0) {
        return { ok: true, results: [], query, cached: false, message: "No web results matched this query." };
      }
      if (this.fetchPages && this.safeFetch) {
        results = await Promise.all(
          results.map(async (result) => {
            // Providers like Tavily already return extracted content; only fetch thin snippets.
            if (result.content.length >= 400) return result;
            try {
              const page = await this.safeFetch!.fetchText(result.url);
              return this.processor.enrichWithFetchedContent(result, page?.text ?? null);
            } catch {
              return result;
            }
          }),
        );
      }
      return { ok: true, results, query, cached: false };
    } catch (error) {
      this.logger?.warn(
        { provider: provider.name, err: error instanceof Error ? error.message : String(error) },
        "Web search failed",
      );
      return {
        ok: false,
        results: [],
        query,
        cached: false,
        reason: "provider_error",
        message: "Web search is temporarily unavailable.",
      };
    }
  }
}
