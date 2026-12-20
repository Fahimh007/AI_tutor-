import { describe, expect, it } from "vitest";
import {
  SearchResultProcessorService,
  authorityScoreForDomain,
  cleanSnippetText,
  normalizePublishedDate,
  stripHtmlToText,
} from "../../src/services/search/search-result-processor.service.js";
import type { ProcessedWebResult, RawWebResult } from "../../src/services/search/types.js";
import { testConfig } from "./helpers.js";

const NOW = new Date("2026-06-15T12:00:00Z");
const processor = new SearchResultProcessorService(
  testConfig({
    SEARCH_BLOCKED_DOMAINS: "spam.example",
    WEB_MAX_CONTENT_CHARS: "1800",
    SEARCH_MAX_RESULTS: "5",
  }),
  () => NOW,
);

function raw(overrides: Partial<RawWebResult> = {}): RawWebResult {
  return {
    title: "A real title",
    url: "https://example.org/article",
    content: "A snippet with enough words to be useful for a student researching the topic.",
    ...overrides,
  };
}

describe("authorityScoreForDomain", () => {
  it("assigns tiers by domain type", () => {
    expect(authorityScoreForDomain("nasa.gov")).toBe(0.95);
    expect(authorityScoreForDomain("www.mit.edu")).toBe(0.95);
    expect(authorityScoreForDomain("arxiv.org")).toBe(0.9);
    expect(authorityScoreForDomain("en.wikipedia.org")).toBe(0.7);
    expect(authorityScoreForDomain("reuters.com")).toBe(0.7);
    expect(authorityScoreForDomain("reddit.com")).toBe(0.35);
    expect(authorityScoreForDomain("random-blog.example")).toBe(0.55);
    // A look-alike domain must not inherit the authority of a listed one.
    expect(authorityScoreForDomain("notnasa.gov.example")).toBe(0.55);
    expect(authorityScoreForDomain("notarxiv.org")).toBe(0.55);
  });
});

describe("normalizePublishedDate", () => {
  it("keeps real dates as YYYY-MM-DD", () => {
    expect(normalizePublishedDate("2024-03-05T10:30:00Z", NOW)).toBe("2024-03-05");
    expect(normalizePublishedDate("2025-11-20", NOW)).toBe("2025-11-20");
    expect(normalizePublishedDate("Mar 5, 2024", NOW)).toBe("2024-03-05");
    expect(normalizePublishedDate("March 5, 2024", NOW)).toBe("2024-03-05");
    expect(normalizePublishedDate("2024-03-05T23:30:00-05:00", NOW)).toBe("2024-03-06");
  });

  it("rejects missing, imprecise or implausible dates instead of guessing", () => {
    expect(normalizePublishedDate(null, NOW)).toBeNull();
    expect(normalizePublishedDate("", NOW)).toBeNull();
    expect(normalizePublishedDate(2024, NOW)).toBeNull();
    expect(normalizePublishedDate("2024", NOW)).toBeNull();
    expect(normalizePublishedDate("2024-03", NOW)).toBeNull();
    expect(normalizePublishedDate("not a date", NOW)).toBeNull();
    expect(normalizePublishedDate("1985-01-01", NOW)).toBeNull();
    expect(normalizePublishedDate("2030-01-01", NOW)).toBeNull();
  });
});

describe("HTML cleaning helpers", () => {
  it("strips scripts/styles and converts block elements into readable text", () => {
    const html =
      "<html><head><style>.x{color:red}</style><script>alert('xss')</script></head><body><h1>Title</h1><p>First para.</p><ul><li>Point A</li><li>Point B</li></ul></body></html>";
    const text = stripHtmlToText(html);
    expect(text).toContain("Title");
    expect(text).toContain("First para.");
    expect(text).toContain("Point A");
    expect(text).not.toContain("alert");
    expect(text).not.toContain("color:red");
  });

  it("cleans snippet text, collapses whitespace and fixes spacing before punctuation", () => {
    expect(cleanSnippetText("  Hello   <b>world</b> .\n\nNext\tline.  ", 100)).toBe("Hello world. Next line.");
    expect(cleanSnippetText("x".repeat(40), 10)).toHaveLength(10);
    expect(cleanSnippetText("", 10)).toBe("");
  });
});

describe("SearchResultProcessorService.process", () => {
  it("keeps provider metadata intact and never fabricates missing values", () => {
    const processed = processor.process([
      raw({ title: "  Newton's Laws — <b>NASA</b> Science ", url: "https://science.nasa.gov/newton-laws/", publishedDate: "2025-02-01" }),
      raw({ title: "", url: "https://example.org/no-title", content: "Some content about the topic." }),
    ]);
    const nasa = processed.find((item) => item.domain === "science.nasa.gov");
    expect(nasa).toMatchObject({
      title: "Newton's Laws — NASA Science",
      url: "https://science.nasa.gov/newton-laws/",
      domain: "science.nasa.gov",
      publishedDate: "2025-02-01",
      authorityScore: 0.95,
      providerScore: null,
    });
    const noTitle = processed.find((item) => item.domain === "example.org");
    // Missing title falls back to the domain, missing date stays null.
    expect(noTitle?.title).toBe("example.org");
    expect(noTitle?.publishedDate).toBeNull();
  });

  it("rejects unsafe, private, credentialed, non-http and malformed URLs", () => {
    const processed = processor.process([
      raw({ url: "javascript:alert(1)" }),
      raw({ url: "http://localhost:8000/admin" }),
      raw({ url: "http://127.0.0.1/secret" }),
      raw({ url: "http://169.254.169.254/latest/meta-data/" }),
      raw({ url: "http://10.0.0.5/internal" }),
      raw({ url: "http://[::1]/" }),
      raw({ url: "http://user:pass@example.org/" }),
      raw({ url: "ftp://example.org/file" }),
      raw({ url: "https://example.org:8443/odd-port" }),
      raw({ url: "https://internal-only/" }),
      raw({ url: "not a url" }),
      raw({ url: "https://93.184.216.34/ok" }),
    ]);
    expect(processed.map((item) => item.url)).toEqual(["https://93.184.216.34/ok"]);
  });

  it("drops blocked domains, including default low-signal sites and configured extras", () => {
    const processed = processor.process([
      raw({ url: "https://www.reddit.com/r/ask" }),
      raw({ url: "https://pinterest.com/pin/1" }),
      raw({ url: "https://spam.example/page" }),
      raw({ url: "https://sub.spam.example/page" }),
      raw({ url: "https://notreddit.com/page" }),
    ]);
    expect(processed.map((item) => item.url)).toEqual(["https://notreddit.com/page"]);
  });

  it("deduplicates by normalized URL and by domain+title", () => {
    const processed = processor.process([
      raw({ url: "https://Example.org/article/", title: "Same story" }),
      raw({ url: "https://example.org/article", title: "Different title" }),
      raw({ url: "https://example.org/other", title: "  SAME   story " }),
      raw({ url: "https://example.org/other-2", title: "Another story" }),
    ]);
    expect(processed.map((item) => item.url)).toEqual([
      "https://example.org/article/",
      "https://example.org/other-2",
    ]);
  });

  it("drops results with no usable text and those without a URL", () => {
    const processed = processor.process([
      raw({ content: "   ", url: "https://example.org/empty" }),
      raw({ content: "<script>only script</script>", url: "https://example.org/script" }),
      { title: "missing url", content: "text" } as unknown as RawWebResult,
      raw({ url: "https://example.org/good" }),
    ]);
    expect(processed.map((item) => item.url)).toEqual(["https://example.org/good"]);
  });

  it("ranks by authority first, then provider score, then URL", () => {
    const processed = processor.process(
      [
        raw({ url: "https://example.org/low", title: "Low", score: 0.5 }),
        raw({ url: "https://example.org/high", title: "High", score: 0.1 }),
        raw({ url: "https://example.org/high-b", title: "High B", score: 0.8 }),
        raw({ url: "https://example.org/high-a", title: "High A", score: 0.8 }),
        raw({ url: "https://www.nasa.gov/a", title: "NASA A" }),
        raw({ url: "https://www.nasa.gov/b", title: "NASA B" }),
      ],
      { maxResults: 10 },
    );
    expect(processed.map((item) => `${item.domain}${new URL(item.url).pathname}`)).toEqual([
      "nasa.gov/a",
      "nasa.gov/b",
      "example.org/high-a",
      "example.org/high-b",
      "example.org/low",
      "example.org/high",
    ]);
    expect(processed[2].providerScore).toBe(0.8);
    expect(processed[4].providerScore).toBe(0.5);
    expect(processed[5].providerScore).toBe(0.1);
  });

  it("honours maxResults and prefers longer rawContent when available", () => {
    const longRaw = "Extracted page text. ".repeat(30);
    const processed = processor.process(
      [
        raw({ url: "https://example.org/a", title: "First result", content: "short snippet", rawContent: longRaw }),
        raw({ url: "https://example.org/b", title: "Second result" }),
        raw({ url: "https://example.org/c", title: "Third result" }),
      ],
      { maxResults: 2 },
    );
    expect(processed).toHaveLength(2);
    expect(processed.map((item) => item.url)).toEqual(["https://example.org/a", "https://example.org/b"]);
    const preferred = processor.process([raw({ url: "https://example.org/a", content: "short snippet", rawContent: longRaw })]);
    expect(preferred[0].content.length).toBeGreaterThan(300);
    expect(preferred[0].snippet).toBe("short snippet");
  });

  it("isBlockedDomain matches subdomains but not look-alikes", () => {
    expect(processor.isBlockedDomain("www.quora.com")).toBe(true);
    expect(processor.isBlockedDomain("sub.spam.example")).toBe(true);
    expect(processor.isBlockedDomain("notquora.com")).toBe(false);
    expect(processor.isBlockedDomain("example.org")).toBe(false);
  });

  it("only replaces content with fetched text when it is substantial, keeping metadata", () => {
    const base: ProcessedWebResult = {
      title: "Real title",
      url: "https://example.org/page",
      domain: "example.org",
      publishedDate: "2025-01-02",
      content: "thin",
      snippet: "thin",
      authorityScore: 0.55,
      providerScore: null,
    };
    expect(processor.enrichWithFetchedContent(base, null)).toBe(base);
    expect(processor.enrichWithFetchedContent(base, "too short to use")).toBe(base);
    const fetched = `Full article body. ${"Details and explanations. ".repeat(20)}`;
    const enriched = processor.enrichWithFetchedContent(base, fetched);
    expect(enriched).not.toBe(base);
    expect(enriched.title).toBe(base.title);
    expect(enriched.url).toBe(base.url);
    expect(enriched.publishedDate).toBe("2025-01-02");
    expect(enriched.content.length).toBeGreaterThan(120);
    expect(enriched.snippet.length).toBeLessThanOrEqual(300);
  });
});
