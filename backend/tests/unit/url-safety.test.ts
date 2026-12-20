import { describe, expect, it, vi } from "vitest";
import {
  isPrivateIp,
  normalizeDomain,
  validatePublicHttpUrl,
} from "../../src/utils/url-safety.js";
import { SafeFetchService, extractReadableText } from "../../src/services/search/safe-fetch.service.js";

describe("isPrivateIp", () => {
  it("flags loopback, private, link-local, CGNAT, reserved and multicast ranges", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "ff02::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateIp(address), address).toBe(true);
    }
  });

  it("accepts public addresses and rejects non-IP input", () => {
    for (const address of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111"]) {
      expect(isPrivateIp(address), address).toBe(false);
    }
    expect(isPrivateIp("example.com")).toBe(true); // unknown -> treated as unsafe
  });
});

describe("validatePublicHttpUrl", () => {
  it("accepts ordinary public http(s) URLs with default ports", () => {
    expect(validatePublicHttpUrl("https://example.org/path?q=1")?.hostname).toBe("example.org");
    expect(validatePublicHttpUrl("http://example.org/")?.protocol).toBe("http:");
    expect(validatePublicHttpUrl("https://example.org:443/a")).not.toBeNull();
    expect(validatePublicHttpUrl("http://example.org:80/a")).not.toBeNull();
    expect(validatePublicHttpUrl("https://93.184.216.34/page")).not.toBeNull();
    expect(validatePublicHttpUrl("https://[2606:4700:4700::1111]/")).not.toBeNull();
    expect(validatePublicHttpUrl("  https://example.org/trimmed  ")?.hostname).toBe("example.org");
  });

  it("rejects non-http schemes, credentials, odd ports and malformed input", () => {
    for (const candidate of [
      "",
      "not a url",
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "file:///etc/passwd",
      "ftp://example.org/file",
      "http://user:pass@example.org/",
      "http://user@example.org/",
      "https://example.org:8443/",
      "https://example.org/" + "a".repeat(2100),
    ]) {
      expect(validatePublicHttpUrl(candidate), candidate).toBeNull();
    }
  });

  it("rejects private, loopback and internal hostnames", () => {
    for (const candidate of [
      "http://localhost/",
      "http://localhost:3000/",
      "https://app.localhost/",
      "http://127.0.0.1/",
      "http://10.0.0.1/",
      "http://192.168.1.10/",
      "http://172.20.0.5/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fe80::1]/",
      "https://intranet/",
      "https://printer.local/",
      "https://metadata.google.internal/",
      "https://router.home.arpa/",
      "https://db.lan/",
    ]) {
      expect(validatePublicHttpUrl(candidate), candidate).toBeNull();
    }
  });

  it("strips a leading www. when normalizing the domain", () => {
    expect(normalizeDomain(new URL("https://www.NASA.gov/path"))).toBe("nasa.gov");
    expect(normalizeDomain(new URL("https://sub.example.org"))).toBe("sub.example.org");
  });
});

describe("extractReadableText", () => {
  it("prefers article/main content and drops navigation, scripts and chrome", () => {
    const html = `
      <html><body>
        <nav>Home About Login</nav>
        <article>
          <h1>Photosynthesis</h1>
          <p>Plants convert light energy into chemical energy.</p>
          <script>track()</script>
          <aside>Related links</aside>
        </article>
        <footer>Copyright</footer>
      </body></html>`;
    const text = extractReadableText(html, 5_000);
    expect(text).toContain("Photosynthesis");
    expect(text).toContain("Plants convert light energy into chemical energy.");
    expect(text).not.toContain("track()");
    expect(text).not.toContain("Home About Login");
    expect(text).not.toContain("Copyright");
    expect(extractReadableText(html, 20).length).toBeLessThanOrEqual(20);
  });
});

describe("SafeFetchService", () => {
  const PUBLIC_URL = "https://93.184.216.34/article";
  const htmlResponse = (body: string, init: { status?: number; headers?: Record<string, string> } = {}) =>
    new Response(body, {
      status: init.status ?? 200,
      headers: { "content-type": "text/html; charset=utf-8", ...(init.headers ?? {}) },
    });

  it("refuses private or invalid URLs before performing any network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const service = new SafeFetchService(2_000, 5_000, fetchImpl);
    expect(await service.fetchText("http://127.0.0.1/admin")).toBeNull();
    expect(await service.fetchText("http://169.254.169.254/latest/meta-data/")).toBeNull();
    expect(await service.fetchText("file:///etc/passwd")).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("extracts readable text from an HTML page and normalizes the domain", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      htmlResponse("<html><body><main><h1>Title</h1><p>Body paragraph for the student.</p></main></body></html>"),
    );
    const service = new SafeFetchService(2_000, 5_000, fetchImpl);
    const result = await service.fetchText(PUBLIC_URL);
    expect(result).not.toBeNull();
    expect(result?.url).toBe(PUBLIC_URL);
    expect(result?.domain).toBe("93.184.216.34");
    expect(result?.text).toContain("Body paragraph for the student.");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(PUBLIC_URL);
    expect(init?.redirect).toBe("manual");
  });

  it("follows validated redirects and re-checks each hop", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://93.184.216.35/final" } }))
      .mockResolvedValueOnce(htmlResponse("<html><body><p>Final page text for the evidence block.</p></body></html>"));
    const service = new SafeFetchService(2_000, 5_000, fetchImpl);
    const result = await service.fetchText(PUBLIC_URL);
    expect(result?.url).toBe("https://93.184.216.35/final");
    expect(result?.text).toContain("Final page text");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects redirects to private addresses or non-http schemes", async () => {
    for (const location of ["http://127.0.0.1/secret", "http://169.254.169.254/", "file:///etc/passwd", "http://internal/"]) {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location } }));
      const service = new SafeFetchService(2_000, 5_000, fetchImpl);
      expect(await service.fetchText(PUBLIC_URL), location).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("gives up after too many redirects or when a redirect has no location", async () => {
    const loopFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(null, { status: 302, headers: { location: PUBLIC_URL } }),
    );
    const loopService = new SafeFetchService(2_000, 5_000, loopFetch);
    expect(await loopService.fetchText(PUBLIC_URL)).toBeNull();
    expect(loopFetch).toHaveBeenCalledTimes(4); // initial + 3 redirects

    const noLocation = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302 }));
    expect(await new SafeFetchService(2_000, 5_000, noLocation).fetchText(PUBLIC_URL)).toBeNull();
  });

  it("rejects non-OK responses, unsupported content types, oversized bodies and network errors", async () => {
    const notFound = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse("missing", { status: 404 }));
    expect(await new SafeFetchService(2_000, 5_000, notFound).fetchText(PUBLIC_URL)).toBeNull();

    const pdf = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("%PDF-1.4", { status: 200, headers: { "content-type": "application/pdf" } }),
    );
    expect(await new SafeFetchService(2_000, 5_000, pdf).fetchText(PUBLIC_URL)).toBeNull();

    const huge = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse("a".repeat(700_000)));
    expect(await new SafeFetchService(2_000, 5_000, huge).fetchText(PUBLIC_URL)).toBeNull();

    const failing = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network down"));
    expect(await new SafeFetchService(2_000, 5_000, failing).fetchText(PUBLIC_URL)).toBeNull();

    const empty = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse("<html><body><script>x()</script></body></html>"));
    expect(await new SafeFetchService(2_000, 5_000, empty).fetchText(PUBLIC_URL)).toBeNull();
  });

  it("accepts text/plain bodies and collapses whitespace", async () => {
    const plain = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("Line one\n\n  Line   two", { status: 200, headers: { "content-type": "text/plain" } }),
    );
    const result = await new SafeFetchService(2_000, 5_000, plain).fetchText(PUBLIC_URL);
    expect(result?.text).toBe("Line one Line two");
  });
});
