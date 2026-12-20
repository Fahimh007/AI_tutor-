import type { AppConfig } from "../../config/env.js";
import type { QueryAnalysis } from "../ai/query-analyzer.service.js";
import { buildFallbackSearchQuery } from "../ai/query-analyzer.service.js";

const YEAR_CUE = /\b(latest|newest|today|current(ly)?|recent(ly)?|this year|news|release[ds]?|price|prices|update[ds]?|trending|sota|state of the art)\b/i;

function trimEdgePunctuation(value: string): string {
  return value.replace(/^[\s?!,.;:]+/, "").replace(/[\s?!,.;:]+$/, "");
}

/** Sanitizes a search query: single line, bounded length, no control characters or search operators abuse. */
export function sanitizeSearchQuery(raw: string, maxLength = 220): string {
  const collapsed = raw
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\b(site|filetype|inurl|intitle):/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return trimEdgePunctuation(trimEdgePunctuation(collapsed).slice(0, maxLength));
}

/**
 * Turns the query analysis into at most N concrete web search queries.
 * The analyzer's dedicated searchQuery is preferred; deterministic cleaning guarantees a usable query.
 */
export class SearchQueryService {
  private readonly maxQueries: number;

  constructor(config: Pick<AppConfig, "SEARCH_MAX_QUERIES_PER_TURN">, private readonly now: () => Date = () => new Date()) {
    this.maxQueries = config.SEARCH_MAX_QUERIES_PER_TURN;
  }

  buildQueries(analysis: Pick<QueryAnalysis, "searchQuery" | "standaloneQuery">, originalMessage: string): string[] {
    const primarySource = analysis.searchQuery.trim() || buildFallbackSearchQuery(analysis.standaloneQuery, originalMessage);
    let primary = sanitizeSearchQuery(primarySource);
    if (!primary) primary = sanitizeSearchQuery(originalMessage);
    if (!primary) return [];
    // Anchor vague time-sensitive queries to the current year when they ask for recency without a year.
    if (YEAR_CUE.test(primary) && !/\b(19|20)\d{2}\b/.test(primary)) {
      primary = sanitizeSearchQuery(`${primary} ${this.now().getUTCFullYear()}`);
    }
    return [primary].slice(0, Math.max(1, this.maxQueries));
  }
}
