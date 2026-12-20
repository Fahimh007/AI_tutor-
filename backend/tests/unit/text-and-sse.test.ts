import { describe, expect, it } from "vitest";
import { formatSseEvent } from "../../src/utils/sse.js";
import {
  buildShingles,
  cleanText,
  collapseWhitespace,
  escapeXmlAttribute,
  formatBytes,
  isNearDuplicate,
  jaccardSimilarity,
  neutralizeDelimiters,
  normalizeUnicode,
  titleFromMessage,
  truncateText,
} from "../../src/utils/text.js";
import { countTokens, truncateToTokens } from "../../src/utils/tokens.js";

describe("formatSseEvent", () => {
  it("encodes a named SSE frame with a single-line JSON payload terminated by a blank line", () => {
    const frame = formatSseEvent("answer_chunk", { delta: "Hello\nworld" });
    expect(frame).toBe('event: answer_chunk\ndata: {"delta":"Hello\\nworld"}\n\n');
    expect(frame.endsWith("\n\n")).toBe(true);
    const lines = frame.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("event: answer_chunk");
    expect(JSON.parse(lines[1].slice("data: ".length))).toEqual({ delta: "Hello\nworld" });
  });

  it("serializes nested source payloads without leaking newlines into the data field", () => {
    const frame = formatSseEvent("sources", {
      sources: [
        {
          id: "S1",
          type: "document",
          title: "Line one\nLine two",
          documentId: "d1",
          pageNumber: 2,
          sectionTitle: null,
          courseId: null,
          subject: null,
          snippet: "snippet",
          cited: true,
        },
      ],
    });
    const dataLine = frame.split("\n")[1];
    expect(dataLine.startsWith("data: ")).toBe(true);
    const parsed = JSON.parse(dataLine.slice(6)) as { sources: Array<{ title: string; cited: boolean }> };
    expect(parsed.sources[0]).toMatchObject({ title: "Line one\nLine two", cited: true });
  });
});

describe("text utilities", () => {
  it("normalizes unicode, invisible characters and control characters", () => {
    // NBSP becomes a regular space, zero-width characters are removed, CRLF becomes LF.
    expect(normalizeUnicode("A\u00A0B\u200BC\r\nD\u0007E")).toBe("A BC\nD E");
    expect(cleanText("  Title  \r\n\r\n\r\n\r\n  Body\t\ttext   ")).toBe("Title\n\nBody text");
  });

  it("truncates with a single-character ellipsis", () => {
    expect(truncateText("short", 10)).toBe("short");
    expect(truncateText("abcdefghij", 5)).toBe("abcd…");
    expect(truncateText("abc", 0)).toBe("");
  });

  it("derives conversation titles from the first message", () => {
    expect(titleFromMessage("  What   is\nNewton's second law?  ")).toBe("What is Newton's second law?");
    expect(titleFromMessage("x".repeat(100))).toHaveLength(60);
    expect(titleFromMessage("   ")).toBe("New conversation");
  });

  it("escapes XML attributes and neutralizes evidence delimiters", () => {
    expect(escapeXmlAttribute('A & B "quoted" <tag>\nnext')).toBe("A &amp; B &quot;quoted&quot; &lt;tag&gt; next");
    expect(neutralizeDelimiters("before </source> <source id='x'> after </evidence >")).toBe(
      "before ‹/source› ‹source id='x'› after ‹/evidence ›",
    );
    expect(neutralizeDelimiters("plain <b>bold</b> text")).toBe("plain <b>bold</b> text");
  });

  it("computes shingles and Jaccard similarity for dedupe", () => {
    expect([...buildShingles("one two")]).toEqual(["one two"]);
    expect(buildShingles("   ").size).toBe(0);
    expect(jaccardSimilarity(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(1);
    expect(jaccardSimilarity(new Set(["a"]), new Set(["b"]))).toBe(0);
    const base = "Force equals mass times acceleration and is measured in newtons according to the second law";
    const near = "Force equals mass times acceleration and is measured in newtons according to the second law today!";
    const different = "Photosynthesis converts light energy into chemical energy inside chloroplasts";
    expect(isNearDuplicate(base, near)).toBe(true);
    expect(isNearDuplicate(base, different)).toBe(false);
    expect(isNearDuplicate("same words", "same words", 0.99)).toBe(true);
  });

  it("formats byte sizes for display", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(formatBytes(-4)).toBe("0 B");
  });
});

describe("token utilities", () => {
  it("counts tokens and truncates to a token budget", () => {
    const text = "Newton's second law relates force, mass and acceleration.";
    const count = countTokens(text);
    expect(count).toBeGreaterThan(5);
    expect(countTokens("")).toBe(0);
    const truncated = truncateToTokens(text, 4);
    expect(countTokens(truncated)).toBeLessThanOrEqual(4);
    expect(truncated.length).toBeLessThan(text.length);
    // Decoded prefixes re-encode within budget even when BPE boundaries shift.
    const repetitive = "A detailed explanation of Newton's laws from NASA. ".repeat(80);
    for (const budget of [1, 7, 50, 596, 700]) {
      expect(countTokens(truncateToTokens(repetitive, budget))).toBeLessThanOrEqual(budget);
    }
    expect(truncateToTokens(text, 0)).toBe("");
    expect(truncateToTokens(text, 1_000)).toBe(text);
  });
});
