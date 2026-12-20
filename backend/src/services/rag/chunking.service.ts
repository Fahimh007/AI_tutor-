import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import type { AppConfig } from "../../config/env.js";
import { countTokens } from "../../utils/tokens.js";
import { cleanText } from "../../utils/text.js";
import type { ParsedDocument } from "./document-parser.service.js";

export interface DocumentChunk {
  index: number;
  content: string;
  tokenCount: number;
  pageNumber: number | null;
  sectionTitle: string;
}

interface RawSection {
  title: string;
  pageNumber: number | null;
  lines: string[];
}

const MARKDOWN_HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const NUMBERED_HEADING = /^(\d+(?:\.\d+){0,3})[.)]?\s+([A-Z][^.!?;:]{1,80})$/;
const CHAPTER_HEADING = /^(chapter|unit|section|lesson|module|part|appendix)\s+[\dIVXivx]+[.:\s-]+(.{1,80})$/i;

/** Detects headings in markdown and plain/numbered text. Code fences are ignored. */
export function detectHeading(line: string): { level: number; title: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 120) return null;
  const markdown = trimmed.match(MARKDOWN_HEADING);
  if (markdown) return { level: markdown[1].length, title: markdown[2].replace(/[*_`]/g, "").trim() };
  const chapter = trimmed.match(CHAPTER_HEADING);
  if (chapter) return { level: 1, title: trimmed.replace(/\s+/g, " ") };
  const numbered = trimmed.match(NUMBERED_HEADING);
  if (numbered && !trimmed.endsWith(".")) {
    // Require a dotted number or a short line without terminal punctuation to avoid false positives.
    if (numbered[1].includes(".") || trimmed.length <= 60) {
      return { level: numbered[1].split(".").length, title: trimmed };
    }
  }
  // ALL CAPS short heading (e.g. "NEWTON'S LAWS OF MOTION")
  if (/^[A-Z][A-Z0-9\s'&:,()\-]{5,80}$/.test(trimmed) && /[A-Z]{3,}/.test(trimmed) && trimmed.split(/\s+/).length <= 10) {
    return { level: 1, title: trimmed };
  }
  return null;
}

/** Splits parsed pages into heading-delimited sections, preserving page numbers. */
export function splitIntoSections(pages: ParsedDocument["pages"]): RawSection[] {
  const sections: RawSection[] = [];
  let current: RawSection = { title: "", pageNumber: pages[0]?.pageNumber ?? null, lines: [] };
  let inCodeFence = false;
  const pushCurrent = () => {
    // A heading without any body text is not a section worth indexing.
    const hasBodyText = current.lines.some((line) => line.trim().length > 0 && detectHeading(line) === null);
    if (hasBodyText) sections.push(current);
  };
  for (const page of pages) {
    const lines = page.text.split("\n");
    for (const line of lines) {
      if (/^\s*(```|~~~)/.test(line)) inCodeFence = !inCodeFence;
      const heading = inCodeFence ? null : detectHeading(line);
      if (heading) {
        pushCurrent();
        current = { title: heading.title, pageNumber: page.pageNumber, lines: [line.trim()] };
      } else {
        if (current.lines.length === 0 && line.trim()) current.pageNumber = page.pageNumber;
        current.lines.push(line);
      }
    }
    // Start the next page's leading text as its own section if it continues a previous page's section,
    // so chunk page numbers stay accurate.
    if (page !== pages[pages.length - 1] && current.lines.some((line) => line.trim().length > 0)) {
      pushCurrent();
      current = { title: current.title, pageNumber: null, lines: [] };
    }
  }
  pushCurrent();
  return sections;
}

export interface ChunkingOptions {
  chunkSizeTokens: number;
  chunkOverlapTokens: number;
  maxChunks: number;
}

export function createTextSplitter(options: Pick<ChunkingOptions, "chunkSizeTokens" | "chunkOverlapTokens">) {
  return new RecursiveCharacterTextSplitter({
    chunkSize: options.chunkSizeTokens,
    chunkOverlap: options.chunkOverlapTokens,
    keepSeparator: true,
    lengthFunction: (text: string) => countTokens(text),
    separators: ["\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " ", ""],
  });
}

export class ChunkingService {
  private readonly options: ChunkingOptions;

  constructor(config: Pick<AppConfig, "CHUNK_SIZE_TOKENS" | "CHUNK_OVERLAP_TOKENS" | "MAX_CHUNKS_PER_DOCUMENT">) {
    this.options = {
      chunkSizeTokens: config.CHUNK_SIZE_TOKENS,
      chunkOverlapTokens: config.CHUNK_OVERLAP_TOKENS,
      maxChunks: config.MAX_CHUNKS_PER_DOCUMENT,
    };
  }

  async chunkDocument(document: ParsedDocument): Promise<DocumentChunk[]> {
    const sections = splitIntoSections(document.pages);
    const chunks: DocumentChunk[] = [];

    for (const section of sections) {
      const lines = section.lines;
      const firstIndex = lines.findIndex((line) => line.trim().length > 0);
      if (firstIndex < 0) continue;
      // Heading-delimited sections keep the heading line, while page-continuation sections only
      // carry the inherited title. Either way the heading is used as a context prefix below.
      const headingLine = section.title && detectHeading(lines[firstIndex]) ? lines[firstIndex].trim() : "";
      const prefix = (headingLine || section.title).replace(/\s+/g, " ").trim();
      const bodyStart = firstIndex + (headingLine ? 1 : 0);
      const body = cleanText(lines.slice(bodyStart).join("\n"));
      if (!body || body.replace(/\s+/g, "").length < 3) continue;

      // Every chunk is prefixed with its section heading so it stays self-describing in the
      // vector index, and the body is split with the remaining token budget so chunks never
      // exceed CHUNK_SIZE_TOKENS. A heading is never emitted as a standalone chunk.
      const prefixTokens = prefix ? countTokens(`${prefix}\n`) : 0;
      const prefixedSize = this.options.chunkSizeTokens - prefixTokens - 4;
      const canPrefix = prefixTokens > 0 && prefixedSize > this.options.chunkOverlapTokens;
      const splitter = createTextSplitter({
        chunkSizeTokens: canPrefix ? prefixedSize : this.options.chunkSizeTokens,
        chunkOverlapTokens: this.options.chunkOverlapTokens,
      });
      const pieces = await splitter.splitText(body);
      for (const rawPiece of pieces) {
        const piece = rawPiece.trim();
        if (!piece) continue;
        const content = canPrefix ? `${prefix}\n${piece}` : piece;
        chunks.push({
          index: chunks.length,
          content,
          tokenCount: countTokens(content),
          pageNumber: section.pageNumber,
          sectionTitle: section.title.slice(0, 160),
        });
        if (chunks.length > this.options.maxChunks) {
          throw new Error(
            `Document produces more than ${this.options.maxChunks} chunks. Split the file into smaller parts or raise MAX_CHUNKS_PER_DOCUMENT.`,
          );
        }
      }
    }
    if (chunks.length === 0) throw new Error("No readable text was found in the document.");
    return chunks;
  }
}
