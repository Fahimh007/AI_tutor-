import * as cheerio from "cheerio";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { AppError } from "../../utils/errors.js";
import { cleanText } from "../../utils/text.js";

export interface ParsedPage {
  pageNumber: number | null;
  text: string;
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
}

const SUPPORTED_EXTENSIONS = new Set(["pdf", "txt", "md", "markdown", "docx", "html", "htm"]);

export function isSupportedExtension(extension: string): boolean {
  return SUPPORTED_EXTENSIONS.has(extension.toLowerCase());
}

/** Converts HTML into light markdown so headings survive for section-aware chunking. */
export function htmlToStructuredText(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, template, svg, canvas, iframe, nav, footer, header, aside, form").remove();
  $("br").replaceWith("\n");
  $("h1, h2, h3, h4, h5, h6").each((_, element) => {
    const tag = (element as { tagName?: string }).tagName?.toLowerCase() ?? "h1";
    const level = Number(tag.slice(1)) || 1;
    const text = $(element).text().replace(/\s+/g, " ").trim();
    $(element).replaceWith(`\n\n${"#".repeat(Math.min(6, level))} ${text}\n\n`);
  });
  $("li").each((_, element) => {
    $(element).prepend("\n- ");
  });
  $("p, div, section, article, main, blockquote, pre, table, tr").each((_, element) => {
    $(element).append("\n\n");
  });
  return $("body").length > 0 ? $("body").text() : $.root().text();
}

export class DocumentParserService {
  async parse(buffer: Buffer, extension: string): Promise<ParsedDocument> {
    const ext = extension.toLowerCase();
    try {
      if (ext === "pdf") return await this.parsePdf(buffer);
      if (ext === "docx") return await this.parseDocx(buffer);
      if (ext === "html" || ext === "htm") {
        const html = buffer.toString("utf8");
        const text = cleanText(htmlToStructuredText(html));
        if (!text) throw new AppError(422, "DOCUMENT_EMPTY", "The HTML file does not contain readable text.");
        return { pages: [{ pageNumber: null, text }], pageCount: 1 };
      }
      if (ext === "txt" || ext === "md" || ext === "markdown") {
        const text = cleanText(buffer.toString("utf8"));
        if (!text) throw new AppError(422, "DOCUMENT_EMPTY", "The file does not contain readable text.");
        return { pages: [{ pageNumber: null, text }], pageCount: 1 };
      }
      throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", `Unsupported file type: .${ext}`);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(422, "DOCUMENT_PARSE_FAILED", "The document could not be read. It may be corrupted or password-protected.", {
        cause: error,
      });
    }
  }

  private async parsePdf(buffer: Buffer): Promise<ParsedDocument> {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const pages = result.pages.map((page) => ({
        pageNumber: page.num,
        text: cleanText(page.text),
      }));
      const hasText = pages.some((page) => page.text.replace(/\s+/g, "").length > 20);
      if (!hasText) {
        throw new AppError(
          422,
          "DOCUMENT_EMPTY",
          "No selectable text was found in this PDF. Scanned PDFs need OCR before upload.",
        );
      }
      return { pages, pageCount: result.total || pages.length };
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }

  private async parseDocx(buffer: Buffer): Promise<ParsedDocument> {
    const result = await mammoth.extractRawText({ buffer });
    const text = cleanText(result.value ?? "");
    if (!text) throw new AppError(422, "DOCUMENT_EMPTY", "The DOCX file does not contain readable text.");
    // mammoth does not expose page numbers; headings are preserved as plain paragraphs.
    return { pages: [{ pageNumber: null, text }], pageCount: 1 };
  }
}
