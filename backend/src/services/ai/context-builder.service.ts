import type { RagSource, Source, WebSource } from "@ai-tutor/shared";
import type { RetrievedPassage } from "../rag/retrieval.service.js";
import type { ProcessedWebResult } from "../search/types.js";
import { countTokens, truncateToTokens } from "../../utils/tokens.js";
import {
  collapseWhitespace,
  escapeXmlAttribute,
  neutralizeDelimiters,
  truncateText,
} from "../../utils/text.js";

export interface RagEvidence extends RetrievedPassage {
  sourceId: string;
}

export interface WebEvidence extends ProcessedWebResult {
  sourceId: string;
}

export interface ContextBuilderInput {
  passages: RetrievedPassage[];
  webResults: ProcessedWebResult[];
  ragBudgetTokens: number;
  webBudgetTokens: number;
  retrievedAt?: string;
}

export interface BuiltContext {
  evidenceXml: string;
  passages: RagEvidence[];
  webResults: WebEvidence[];
  sources: Source[];
  usedRagTokens: number;
  usedWebTokens: number;
}

function makeSnippet(text: string, maxLength = 280): string {
  return truncateText(collapseWhitespace(text), maxLength);
}

/**
 * Builds the evidence block and the authoritative server-side source registry.
 * Source IDs are assigned here ([S1..] for course documents, [W1..] for web pages) and are
 * the only IDs a later answer may cite. Text is bounded by token budgets.
 */
export class ContextBuilderService {
  build(input: ContextBuilderInput): BuiltContext {
    const retrievedAt = input.retrievedAt ?? new Date().toISOString().slice(0, 10);
    const blocks: string[] = [];
    const passages: RagEvidence[] = [];
    const webResults: WebEvidence[] = [];
    const sources: Source[] = [];
    let usedRagTokens = 0;
    let usedWebTokens = 0;

    for (const passage of input.passages) {
      const remaining = input.ragBudgetTokens - usedRagTokens;
      if (remaining < 60) break;
      const content = truncateToTokens(passage.content.trim(), Math.min(remaining, 1_500));
      if (!content.trim()) continue;
      const sourceId = `S${passages.length + 1}`;
      const evidence: RagEvidence = { ...passage, content, sourceId };
      passages.push(evidence);
      usedRagTokens += countTokens(content);
      const attrs = [
        `id="${sourceId}"`,
        `kind="document"`,
        `title="${escapeXmlAttribute(passage.documentName)}"`,
        passage.sectionTitle ? `section="${escapeXmlAttribute(passage.sectionTitle)}"` : "",
        passage.pageNumber ? `page="${passage.pageNumber}"` : "",
        passage.subject ? `subject="${escapeXmlAttribute(passage.subject)}"` : "",
      ]
        .filter(Boolean)
        .join(" ");
      blocks.push(`<source ${attrs}>\n${neutralizeDelimiters(content)}\n</source>`);

      const source: RagSource = {
        id: sourceId,
        type: "document",
        title: passage.documentName,
        documentId: passage.documentId,
        pageNumber: passage.pageNumber,
        sectionTitle: passage.sectionTitle,
        courseId: passage.courseId,
        subject: passage.subject || null,
        snippet: makeSnippet(passage.content),
        cited: false,
      };
      sources.push(source);
    }

    for (const result of input.webResults) {
      const remaining = input.webBudgetTokens - usedWebTokens;
      if (remaining < 50) break;
      const text = result.content.trim() || result.snippet.trim();
      if (!text) continue;
      const content = truncateToTokens(text, Math.min(remaining, 700));
      const sourceId = `W${webResults.length + 1}`;
      webResults.push({ ...result, content, sourceId });
      usedWebTokens += countTokens(content);
      const attrs = [
        `id="${sourceId}"`,
        `kind="web"`,
        `title="${escapeXmlAttribute(result.title)}"`,
        `url="${escapeXmlAttribute(result.url)}"`,
        `domain="${escapeXmlAttribute(result.domain)}"`,
        result.publishedDate ? `published="${escapeXmlAttribute(result.publishedDate)}"` : "",
        `retrieved="${escapeXmlAttribute(retrievedAt)}"`,
      ]
        .filter(Boolean)
        .join(" ");
      blocks.push(`<source ${attrs}>\n${neutralizeDelimiters(content)}\n</source>`);

      const webSource: WebSource = {
        id: sourceId,
        type: "web",
        title: result.title,
        url: result.url,
        domain: result.domain,
        publishedDate: result.publishedDate,
        snippet: makeSnippet(result.snippet || result.content),
        cited: false,
      };
      sources.push(webSource);
    }

    return {
      evidenceXml: blocks.join("\n\n"),
      passages,
      webResults,
      sources,
      usedRagTokens,
      usedWebTokens,
    };
  }
}

/** Renders a compact numbered evidence list used in prompts for analysis/reranking helpers. */
export function renderEvidenceList(items: Array<{ id: string; label: string; text: string }>): string {
  return items.map((item) => `[${item.id}] ${item.label}\n${item.text}`).join("\n\n");
}
