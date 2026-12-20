import * as cheerio from "cheerio";
import { normalizeDomain, resolvesToPublicAddress, validatePublicHttpUrl } from "../../utils/url-safety.js";

const MAX_REDIRECTS = 3;
const MAX_BYTES = 600_000;

export interface SafeFetchResult {
  url: string;
  domain: string;
  text: string;
}

export function extractReadableText(html: string, maxChars: number): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, template, svg, canvas, iframe, nav, footer, header, aside, form, button").remove();
  const main = $("article").first().length > 0 ? $("article").first() : $("main").first().length > 0 ? $("main").first() : $("body");
  // Preserve block boundaries as newlines for readable excerpts.
  const raw = main
    .find("h1, h2, h3, h4, p, li, blockquote, pre, tr")
    .after("\n")
    .end()
    .text();
  return raw
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim()
    .slice(0, maxChars);
}

/**
 * Fetches a public web page with SSRF protections:
 * - only http(s) URLs without credentials or unusual ports
 * - hostname must resolve exclusively to public IP addresses
 * - redirects are followed manually (max 3), each hop re-validated
 * - response size and content type are bounded
 */
export class SafeFetchService {
  constructor(
    private readonly timeoutMs: number,
    private readonly maxChars: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async fetchText(rawUrl: string): Promise<SafeFetchResult | null> {
    let current = validatePublicHttpUrl(rawUrl);
    if (!current) return null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const hostname = current.hostname.replace(/^\[|\]$/g, "");
      if (!(await resolvesToPublicAddress(hostname))) return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      timer.unref?.();
      try {
        const response = await this.fetchImpl(current.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "user-agent": "AITutorBot/1.0 (educational research assistant)",
            accept: "text/html, application/xhtml+xml, text/plain;q=0.9",
          },
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) return null;
          const next = validatePublicHttpUrl(new URL(location, current).toString());
          if (!next) return null;
          current = next;
          continue;
        }
        if (!response.ok) return null;
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        if (!contentType.includes("text/html") && !contentType.includes("text/plain") && !contentType.includes("application/xhtml")) {
          return null;
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > MAX_BYTES) return null;
        const body = new TextDecoder("utf-8").decode(buffer);
        const text = contentType.includes("text/plain")
          ? body.replace(/\s+/g, " ").trim().slice(0, this.maxChars)
          : extractReadableText(body, this.maxChars);
        if (!text) return null;
        return { url: current.toString(), domain: normalizeDomain(current), text };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }
}
