/** A normalized web result after provider retrieval and server-side processing. */
export interface ProcessedWebResult {
  title: string;
  url: string;
  domain: string;
  /** ISO date (YYYY-MM-DD) or ISO timestamp when the provider supplied one; never invented. */
  publishedDate: string | null;
  /** Cleaned text used for the evidence block and snippet. */
  content: string;
  snippet: string;
  /** Higher is more authoritative (computed from domain type, not from provider ranking). */
  authorityScore: number;
  /** Provider relevance score when available (higher is better). */
  providerScore: number | null;
}

/** Raw result shape returned by search providers before validation/cleaning. */
export interface RawWebResult {
  title: string;
  url: string;
  content: string;
  rawContent?: string | null;
  publishedDate?: string | null;
  score?: number | null;
}
