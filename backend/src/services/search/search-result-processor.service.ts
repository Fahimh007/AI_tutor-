import * as cheerio from "cheerio";
import type { AppConfig } from "../../config/env.js";
import { collapseWhitespace, truncateText } from "../../utils/text.js";
import { normalizeDomain, validatePublicHttpUrl } from "../../utils/url-safety.js";
import type { ProcessedWebResult, RawWebResult } from "./types.js";

/** Domains recognized as authoritative for study/research contexts (subdomains also match). */
const HIGH_AUTHORITY_SUFFIXES = [".gov", ".edu", ".mil", ".ac.uk", ".edu.au", ".ac.jp", ".edu.cn", ".ac.in"];
const HIGH_AUTHORITY_DOMAINS = [
  "who.int",
  "un.org",
  "unesco.org",
  "worldbank.org",
  "oecd.org",
  "nature.com",
  "science.org",
  "sciencedirect.com",
  "springer.com",
  "link.springer.com",
  "wiley.com",
  "arxiv.org",
  "ieee.org",
  "acm.org",
  "pubmed.ncbi.nlm.nih.gov",
  "ncbi.nlm.nih.gov",
  "nih.gov",
  "cdc.gov",
  "nasa.gov",
  "noaa.gov",
  "nist.gov",
  "cern.ch",
  "openstax.org",
  "ocw.mit.edu",
  "khanacademy.org",
  "britannica.com",
  "scholarpedia.org",
  "plato.stanford.edu",
  "stanford.edu",
  "mit.edu",
  "harvard.edu",
  "ox.ac.uk",
  "cam.ac.uk",
];
const REPUTABLE_DOMAINS = [
  "reuters.com",
  "apnews.com",
  "bbc.com",
  "bbc.co.uk",
  "npr.org",
  "nytimes.com",
  "theguardian.com",
  "economist.com",
  "washingtonpost.com",
  "wikipedia.org",
  "docs.python.org",
  "developer.mozilla.org",
  "mathworld.wolfram.com",
  "ourworldindata.org",
  "pewresearch.org",
  "gallup.com",
  "statista.com",
];
const LOW_SIGNAL_DOMAINS = [
  "pinterest.com",
  "quora.com",
  "answers.com",
  "ehow.com",
  "slideshare.net",
  "scribd.com",
  "coursehero.com",
  "chegg.com",
  "brainly.com",
  "tiktok.com",
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "reddit.com",
  "youtube.com",
  "medium.com",
  "blogspot.com",
  "wordpress.com",
];

function domainMatches(domain: string, entry: string): boolean {
  return domain === entry || domain.endsWith(`.${entry}`);
}

/** Authority score in [0, 1] derived solely from the result's domain. */
export function authorityScoreForDomain(domain: string): number {
  const lower = domain.toLowerCase();
  if (HIGH_AUTHORITY_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return 0.95;
  if (HIGH_AUTHORITY_DOMAINS.some((entry) => domainMatches(lower, entry))) return 0.9;
  if (REPUTABLE_DOMAINS.some((entry) => domainMatches(lower, entry))) return 0.7;
  if (LOW_SIGNAL_DOMAINS.some((entry) => domainMatches(lower, entry))) return 0.35;
  return 0.55;
}

/** Parses a provider-supplied publication date into YYYY-MM-DD, rejecting implausible values. */
export function normalizePublishedDate(raw: unknown, now: Date = new Date()): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const value = raw.trim();
  // Plain year-month or year is too imprecise to display as a publication date.
  if (/^\d{4}$/.test(value) || /^\d{4}-\d{2}$/.test(value)) return null;
  // Date-only or zone-less strings (e.g. "Mar 5, 2024") would otherwise be parsed in the server's
  // local timezone and can shift to the previous/next day. Treat them as UTC instead.
  const hasZone = /(?:z|[+-]\d{2}:?\d{2}|\b(?:gmt|utc)\b)\s*$/i.test(value);
  const parsed = new Date(hasZone ? value : `${value} UTC`);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  if (year < 1990 || year > now.getUTCFullYear() + 1) return null;
  return parsed.toISOString().slice(0, 10);
}

/** Converts HTML (if present) into plain text without scripts/styles. */
export function stripHtmlToText(input: string): string {
  if (!input) return "";
  if (!/<[a-z][\s\S]*>/i.test(input)) return input;
  const $ = cheerio.load(input);
  $("script, style, noscript, template, svg, iframe").remove();
  $("br, p, div, li, h1, h2, h3, h4, h5, h6, tr").each((_, element) => {
    $(element).append("\n");
  });
  return $.root().text();
}

export function cleanSnippetText(input: string, maxChars: number): string {
  const text = collapseWhitespace(stripHtmlToText(input)).replace(/\s+([.,;:!?])/g, "$1");
  return text.slice(0, maxChars).trim();
}

export interface ProcessSearchOptions {
  maxResults: number;
  blockedDomains: string[];
  maxContentChars: number;
  now?: Date;
}

/**
 * Validates, deduplicates, cleans and authority-ranks raw provider results.
 * Never invents titles, URLs, dates, or snippets.
 */
export class SearchResultProcessorService {
  private readonly blockedDomains: string[];
  private readonly maxResultsDefault: number;
  private readonly maxContentChars: number;
  private readonly now: () => Date;

  constructor(
    config: Pick<AppConfig, "SEARCH_BLOCKED_DOMAINS" | "WEB_MAX_CONTENT_CHARS" | "SEARCH_MAX_RESULTS">,
    now: () => Date = () => new Date(),
  ) {
    const configured = config.SEARCH_BLOCKED_DOMAINS.split(",");
    this.blockedDomains = [
      ...new Set([...configured, ...LOW_SIGNAL_DOMAINS].map((d) => d.trim().toLowerCase()).filter(Boolean)),
    ];
    this.maxResultsDefault = config.SEARCH_MAX_RESULTS;
    this.maxContentChars = config.WEB_MAX_CONTENT_CHARS;
    this.now = now;
  }

  isBlockedDomain(domain: string): boolean {
    const lower = domain.toLowerCase();
    return this.blockedDomains.some((blocked) => domainMatches(lower, blocked.replace(/^www\./, "")));
  }

  process(rawResults: RawWebResult[], options: Partial<ProcessSearchOptions> = {}): ProcessedWebResult[] {
    const maxResults = options.maxResults ?? this.maxResultsDefault;
    const blockedDomains = options.blockedDomains ?? this.blockedDomains;
    const maxContentChars = options.maxContentChars ?? this.maxContentChars;
    const now = options.now ?? this.now();
    const seenUrls = new Set<string>();
    const seenDomainTitles = new Set<string>();
    const processed: ProcessedWebResult[] = [];

    for (const raw of rawResults) {
      if (!raw || typeof raw.url !== "string") continue;
      const url = validatePublicHttpUrl(raw.url);
      if (!url) continue;
      const domain = normalizeDomain(url);
      if (blockedDomains.some((blocked) => domainMatches(domain, blocked.replace(/^www\./, "")))) continue;
      const normalizedUrl = `${url.protocol}//${url.hostname.toLowerCase()}${url.pathname.replace(/\/$/, "")}${url.search}`;
      if (seenUrls.has(normalizedUrl)) continue;
      const title = collapseWhitespace(stripHtmlToText(raw.title ?? "")).slice(0, 240) || domain;
      const titleKey = `${domain}|${title.toLowerCase()}`;
      if (seenDomainTitles.has(titleKey)) continue;

      const preferredText = (raw.rawContent && raw.rawContent.trim().length > 200 ? raw.rawContent : raw.content) ?? "";
      const content = cleanSnippetText(preferredText, maxContentChars);
      const snippet = cleanSnippetText(raw.content || preferredText, Math.min(320, maxContentChars));
      // Only register the URL/title as seen once the result is actually usable, so a dropped
      // empty result cannot shadow a later, valid result with the same title.
      if (!content && !snippet) continue;
      seenUrls.add(normalizedUrl);
      seenDomainTitles.add(titleKey);
      processed.push({
        title,
        url: url.toString(),
        domain,
        publishedDate: normalizePublishedDate(raw.publishedDate, now),
        content: content || snippet,
        snippet: snippet || content,
        authorityScore: authorityScoreForDomain(domain),
        providerScore: typeof raw.score === "number" && Number.isFinite(raw.score) ? raw.score : null,
      });
    }

    processed.sort((a, b) => {
      if (b.authorityScore !== a.authorityScore) return b.authorityScore - a.authorityScore;
      const scoreA = a.providerScore ?? 0;
      const scoreB = b.providerScore ?? 0;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.url.localeCompare(b.url);
    });
    return processed.slice(0, maxResults);
  }

  /** Replaces a result's content with safely fetched page text, keeping all source metadata intact. */
  enrichWithFetchedContent(result: ProcessedWebResult, fetchedText: string | null): ProcessedWebResult {
    if (!fetchedText) return result;
    const text = cleanSnippetText(fetchedText, this.maxContentChars);
    if (text.length < 120) return result;
    return {
      ...result,
      content: text,
      snippet: truncateText(collapseWhitespace(text), 300),
    };
  }
}
