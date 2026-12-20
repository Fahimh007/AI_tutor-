import { describe, expect, it } from "vitest";
import {
  ChunkingService,
  createTextSplitter,
  detectHeading,
  splitIntoSections,
} from "../../src/services/rag/chunking.service.js";
import type { ParsedDocument } from "../../src/services/rag/document-parser.service.js";
import { countTokens } from "../../src/utils/tokens.js";
import { testConfig } from "./helpers.js";

const config = (size: number, overlap: number, maxChunks = 3_000) =>
  testConfig({
    CHUNK_SIZE_TOKENS: String(size),
    CHUNK_OVERLAP_TOKENS: String(overlap),
    MAX_CHUNKS_PER_DOCUMENT: String(maxChunks),
  });

describe("detectHeading", () => {
  it("recognizes markdown headings and strips inline emphasis", () => {
    expect(detectHeading("## **Newton's** Second Law ##")).toEqual({ level: 2, title: "Newton's Second Law" });
    expect(detectHeading("# Introduction")).toEqual({ level: 1, title: "Introduction" });
  });

  it("recognizes chapter/unit lines, numbered headings and ALL CAPS headings", () => {
    expect(detectHeading("Chapter 4: Forces and Motion")).toMatchObject({ level: 1 });
    expect(detectHeading("2.1 Newton's First Law")).toEqual({ level: 2, title: "2.1 Newton's First Law" });
    expect(detectHeading("NEWTON'S LAWS OF MOTION")).toEqual({ level: 1, title: "NEWTON'S LAWS OF MOTION" });
  });

  it("does not treat normal sentences, long lines or code as headings", () => {
    expect(detectHeading("Force equals mass times acceleration.")).toBeNull();
    expect(detectHeading("This is a regular sentence that keeps going and going with many words in it.")).toBeNull();
    expect(detectHeading("# " + "x".repeat(130))).toBeNull();
    expect(detectHeading("    ")).toBeNull();
    expect(detectHeading("value = 42")).toBeNull();
  });
});

describe("splitIntoSections", () => {
  it("splits pages into heading-delimited sections and keeps page numbers", () => {
    const pages = [
      { pageNumber: 1, text: "Intro paragraph one.\n\n## Kinematics\nSpeed is distance over time." },
      { pageNumber: 2, text: "Velocity includes direction.\n## Dynamics\nForce causes acceleration." },
    ];
    const sections = splitIntoSections(pages);
    expect(sections.map((section) => section.title)).toEqual(["", "Kinematics", "Kinematics", "Dynamics"]);
    expect(sections.map((section) => section.pageNumber)).toEqual([1, 1, 2, 2]);
    expect(sections[2].lines.join(" ")).toContain("Velocity includes direction.");
    expect(sections[3].lines.join(" ")).toContain("Force causes acceleration.");
  });

  it("ignores heading-like lines inside fenced code blocks", () => {
    const pages = [
      {
        pageNumber: 1,
        text: "Notes\n```python\n# not a heading\nx = 1\n```\nAfter code.",
      },
    ];
    const sections = splitIntoSections(pages);
    expect(sections).toHaveLength(1);
    expect(sections[0].lines.join("\n")).toContain("# not a heading");
  });

  it("skips blank sections", () => {
    const sections = splitIntoSections([{ pageNumber: 1, text: "# One\n\n# Two\nOnly text under two." }]);
    expect(sections.map((section) => section.title)).toEqual(["Two"]);
  });
});

describe("ChunkingService", () => {
  it("keeps section titles and page numbers on each chunk", async () => {
    const document: ParsedDocument = {
      pageCount: 2,
      pages: [
        { pageNumber: 1, text: "# Newton's First Law\nAn object at rest stays at rest unless acted on by a net force." },
        { pageNumber: 2, text: "# Newton's Second Law\nForce equals mass times acceleration, F = ma." },
      ],
    };
    const chunks = await new ChunkingService(config(200, 30)).chunkDocument(document);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_, index) => index));
    expect(chunks[0]).toMatchObject({ sectionTitle: "Newton's First Law", pageNumber: 1 });
    expect(chunks[0].content).toContain("An object at rest stays at rest");
    const second = chunks.find((chunk) => chunk.sectionTitle === "Newton's Second Law");
    expect(second).toBeDefined();
    expect(second?.pageNumber).toBe(2);
    expect(second?.content).toContain("F = ma");
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBe(countTokens(chunk.content));
      expect(chunk.content).toBe(chunk.content.trim());
    }
    expect(chunks.map((chunk) => chunk.content).join(" ").replace(/\s+/g, " ")).toContain("An object at rest stays at rest");
  });

  it("splits long sections into overlapping chunks that stay within the token budget", async () => {
    const sentences = Array.from(
      { length: 40 },
      (_, index) =>
        `Sentence number ${index + 1} explains that the net force on an object equals its mass multiplied by its acceleration in classical mechanics.`,
    );
    const document: ParsedDocument = {
      pageCount: 1,
      pages: [{ pageNumber: null, text: `## Long Section\n${sentences.join(" ")}` }],
    };
    const chunkSize = 140;
    const overlap = 30;
    const chunks = await new ChunkingService(config(chunkSize, overlap)).chunkDocument(document);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(chunkSize);
      expect(chunk.tokenCount).toBeGreaterThan(0);
      expect(chunk.sectionTitle).toBe("Long Section");
      expect(chunk.pageNumber).toBeNull();
    }
    // Every original sentence should survive somewhere in the chunks.
    const combined = chunks.map((chunk) => chunk.content).join(" ");
    for (let index = 1; index <= 40; index += 1) {
      expect(combined).toContain(`Sentence number ${index} `);
    }
    // Consecutive chunks share content (overlap).
    const firstWords = new Set(chunks[0].content.split(/\s+/));
    const secondWords = chunks[1].content.split(/\s+/);
    expect(secondWords.some((word) => firstWords.has(word) && word.length > 4)).toBe(true);
  });

  it("throws when the document exceeds MAX_CHUNKS_PER_DOCUMENT", async () => {
    const document: ParsedDocument = {
      pageCount: 1,
      pages: [{ pageNumber: 1, text: Array.from({ length: 30 }, (_, i) => `Paragraph ${i}. ${"word ".repeat(80)}`).join("\n\n") }],
    };
    await expect(new ChunkingService(config(100, 20, 3)).chunkDocument(document)).rejects.toThrow(
      /more than 3 chunks/,
    );
  });

  it("throws when there is no readable text", async () => {
    const document: ParsedDocument = { pageCount: 1, pages: [{ pageNumber: 1, text: "   \n\n  " }] };
    await expect(new ChunkingService(config(200, 20)).chunkDocument(document)).rejects.toThrow(
      "No readable text was found in the document.",
    );
  });

  it("prefixes every chunk with its section heading so headings are never standalone chunks", async () => {
    const document: ParsedDocument = {
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          text: `## Long Section\n${"Newton's second law relates force, mass and acceleration. ".repeat(60)}`,
        },
      ],
    };
    const chunks = await new ChunkingService(config(160, 30)).chunkDocument(document);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.content.startsWith("## Long Section\n")).toBe(true);
      expect(chunk.tokenCount).toBeLessThanOrEqual(160);
      expect(chunk.sectionTitle).toBe("Long Section");
      // The heading line is not counted twice and the chunk has real body text.
      expect(chunk.content.replace("## Long Section", "").trim().length).toBeGreaterThan(60);
    }
  });

  it("carries an inherited section title into chunks of a section continued on the next page", async () => {
    const document: ParsedDocument = {
      pageCount: 2,
      pages: [
        { pageNumber: 1, text: "## Kinematics\nSpeed is distance over time." },
        { pageNumber: 2, text: "Velocity is speed with direction." },
      ],
    };
    const chunks = await new ChunkingService(config(200, 30)).chunkDocument(document);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ pageNumber: 1, sectionTitle: "Kinematics" });
    expect(chunks[0].content).toContain("Speed is distance over time.");
    expect(chunks[1]).toMatchObject({ pageNumber: 2, sectionTitle: "Kinematics" });
    expect(chunks[1].content).toBe("Kinematics\nVelocity is speed with direction.");
  });

  it("creates a splitter whose length function counts tokens", async () => {
    const splitter = createTextSplitter({ chunkSizeTokens: 40, chunkOverlapTokens: 8 });
    const pieces = await splitter.splitText("Token budgeting matters. ".repeat(30));
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) {
      expect(countTokens(piece)).toBeLessThanOrEqual(40);
    }
  });
});
