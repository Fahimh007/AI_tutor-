import type { AppConfig } from "../../config/env.js";
import type { RawWebResult } from "./types.js";

export interface SearchProvider {
  readonly name: string;
  search(query: string, options: { maxResults: number; signal: AbortSignal }): Promise<RawWebResult[]>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function pickDate(record: Record<string, unknown>): string | null {
  const candidate = record.published_date ?? record.publishedDate ?? record.page_age ?? record.date;
  return typeof candidate === "string" && candidate.trim() ? candidate : null;
}

/** Tavily web search through the LangChain Tavily integration (no agent/tool loop). */
export class TavilySearchProvider implements SearchProvider {
  readonly name = "tavily";
  private readonly tool: import("@langchain/tavily").TavilySearch;

  constructor(config: AppConfig) {
    this.tool = new (class {
      private real: import("@langchain/tavily").TavilySearch | null = null;
      async invoke(input: { query: string }, options: { signal: AbortSignal }): Promise<unknown> {
        if (!this.real) {
          const { TavilySearch } = await import("@langchain/tavily");
          this.real = new TavilySearch({
            tavilyApiKey: config.SEARCH_API_KEY,
            maxResults: config.SEARCH_MAX_RESULTS,
            includeAnswer: false,
            includeRawContent: config.SEARCH_FETCH_PAGES ? "markdown" : false,
            searchDepth: "basic",
          });
        }
        return this.real.invoke(input, { signal: options.signal });
      }
    })() as unknown as import("@langchain/tavily").TavilySearch;
  }

  async search(query: string, options: { maxResults: number; signal: AbortSignal }): Promise<RawWebResult[]> {
    const response = await this.tool.invoke({ query }, { signal: options.signal });
    let payload: unknown = response;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return [];
      }
    }
    if (payload && typeof payload === "object" && "error" in payload) {
      throw new Error(`Tavily search failed: ${String((payload as { error: unknown }).error)}`);
    }
    const results =
      payload && typeof payload === "object" && Array.isArray((payload as { results?: unknown }).results)
        ? ((payload as { results: unknown[] }).results as Array<Record<string, unknown>>)
        : [];
    return results.slice(0, options.maxResults).map((item) => ({
      title: asString(item.title),
      url: asString(item.url),
      content: asString(item.content),
      rawContent: typeof item.raw_content === "string" ? item.raw_content : null,
      publishedDate: pickDate(item),
      score: typeof item.score === "number" ? item.score : null,
    }));
  }
}

/** Brave Search API provider using direct REST calls (no LangChain wrapper needed). */
export class BraveSearchProvider implements SearchProvider {
  readonly name = "brave";

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async search(query: string, options: { maxResults: number; signal: AbortSignal }): Promise<RawWebResult[]> {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(Math.min(20, Math.max(1, options.maxResults))));
    url.searchParams.set("safesearch", "moderate");
    const response = await this.fetchImpl(url.toString(), {
      headers: {
        accept: "application/json",
        "x-subscription-token": this.apiKey,
      },
      signal: options.signal,
    });
    if (!response.ok) {
      throw new Error(`Brave Search returned HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      web?: { results?: Array<Record<string, unknown>> };
    };
    const items = data.web?.results ?? [];
    return items.slice(0, options.maxResults).map((item) => {
      const extra = Array.isArray(item.extra_snippets) ? item.extra_snippets.filter((s): s is string => typeof s === "string") : [];
      return {
        title: asString(item.title),
        url: asString(item.url),
        content: [asString(item.description), ...extra].filter(Boolean).join(" "),
        rawContent: null,
        publishedDate: pickDate(item),
        score: null,
      };
    });
  }
}

export function createSearchProvider(config: AppConfig): SearchProvider | null {
  if (!config.searchConfigured || !config.SEARCH_API_KEY) return null;
  if (config.SEARCH_PROVIDER === "tavily") return new TavilySearchProvider(config);
  if (config.SEARCH_PROVIDER === "brave") return new BraveSearchProvider(config.SEARCH_API_KEY);
  return null;
}
