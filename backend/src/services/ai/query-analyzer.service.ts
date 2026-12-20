import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import type { Logger } from "../../utils/logger.js";
import type { ChatMessage, LlmService } from "./llm.service.js";
import type { PromptService } from "./prompt.service.js";
import { TtlCache } from "../../utils/cache.js";
import { sha256 } from "../../utils/text.js";

const analysisSchema = z.object({
  standaloneQuery: z.string().trim().min(1).max(2000),
  needsRag: z.boolean(),
  needsWeb: z.boolean(),
  searchQuery: z.string().trim().max(300).default(""),
  intent: z
    .enum(["conceptual", "definition", "problem_solving", "current_events", "follow_up", "other"])
    .catch("other"),
});
export type QueryAnalysis = z.infer<typeof analysisSchema> & { source: "llm" | "fallback" };

export interface AnalyzeInput {
  message: string;
  history: ChatMessage[];
  summary: string | null;
  hasCourseDocuments: boolean;
}

const WEB_CUES =
  /\b(latest|newest|today|todays|tonight|yesterday|current(ly)?|recent(ly)?|this (year|week|month)|news|breaking|live|right now|up[- ]to[- ]date|202[4-9]|203\d|price|prices|stock|weather|who won|winner|release[ds]?|released|update[ds]?|trending|recent research|new study|state of the art|sota)\b/i;

const SMALL_TALK =
  /^(hi|hello|hey|hiya|yo|good (morning|afternoon|evening)|thanks|thank you|thx|ok(ay)?|cool|great|got it|bye|goodbye|see you|how are you\??)[\s!,.?]*$/i;

const FOLLOW_UP_CUE =
  /\b(it|its|this|that|these|those|they|them|their|he|she|him|her|one|ones|the same|above|previous|earlier|also|too|instead|why|how so|elaborate|more|continue|go on|what about)\b/i;

const PERSONAL_META =
  /\b(what did (we|i) (just )?(discuss|talk about|ask)|summari[sz]e (our|the) (conversation|chat)|what have we covered)\b/i;

export function heuristicAnalysis(input: AnalyzeInput): QueryAnalysis {
  const message = input.message.trim();
  const lastUser = [...input.history].reverse().find((m) => m.role === "user")?.content;
  const hasWebCue = WEB_CUES.test(message);
  const isSmallTalk = SMALL_TALK.test(message) || PERSONAL_META.test(message);
  const looksLikeFollowUp = message.length < 120 && FOLLOW_UP_CUE.test(message) && Boolean(lastUser);
  const standaloneQuery = looksLikeFollowUp && lastUser ? `${lastUser.slice(0, 400)} — follow-up: ${message}` : message;
  const needsWeb = hasWebCue && !isSmallTalk;
  const needsRag = input.hasCourseDocuments && !isSmallTalk;
  return {
    standaloneQuery,
    needsRag,
    needsWeb,
    searchQuery: needsWeb ? buildFallbackSearchQuery(standaloneQuery, message) : "",
    intent: isSmallTalk ? "other" : hasWebCue ? "current_events" : looksLikeFollowUp ? "follow_up" : "conceptual",
    source: "fallback",
  };
}

const LEADING_INSTRUCTION =
  /^(hey|hi|hello|please|can you|could you|would you|tell me|explain|what is|what are|what's|how does|how do|why is|why do|find|search for|look up)\b[\s,:-]*/i;

/** Produces a compact web query, removing common instruction words. */
export function buildFallbackSearchQuery(standaloneQuery: string, originalMessage = standaloneQuery): string {
  const base = originalMessage.replace(/\s+/g, " ").trim() || standaloneQuery.trim();
  // Strip chained politeness/instruction prefixes, e.g. "Please tell me what is the latest ...".
  let cleaned = base;
  for (let pass = 0; pass < 5; pass += 1) {
    const next = cleaned.replace(LEADING_INSTRUCTION, "");
    if (next === cleaned) break;
    cleaned = next;
  }
  cleaned = cleaned
    .replace(/\b(for me|please|in simple terms|in detail)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || base).slice(0, 200);
}

function parseJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("Analyzer output did not contain a JSON object");
  }
}

export class QueryAnalyzerService {
  private readonly cache: TtlCache<string, QueryAnalysis>;

  constructor(
    private readonly config: AppConfig,
    private readonly llm: LlmService,
    private readonly prompts: PromptService,
    private readonly logger?: Logger,
  ) {
    this.cache = new TtlCache<string, QueryAnalysis>({ ttlMs: 60_000, maxEntries: 300 });
  }

  async analyze(input: AnalyzeInput): Promise<QueryAnalysis> {
    const fallback = heuristicAnalysis(input);
    if (!this.llm.isConfigured()) return fallback;
    const cacheKey = sha256(
      JSON.stringify({
        m: input.message,
        h: input.history.slice(-4).map((x) => `${x.role}:${x.content.slice(0, 500)}`),
        d: input.hasCourseDocuments,
      }),
    );
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const conversation = input.history
      .slice(-6)
      .map((m) => `${m.role === "assistant" ? "Tutor" : "Student"}: ${m.content.slice(0, 700)}`)
      .join("\n");
    const userPrompt = [
      `hasCourseDocuments: ${input.hasCourseDocuments}`,
      input.summary ? `Conversation summary:\n${input.summary.slice(0, 1200)}` : "",
      conversation ? `Recent conversation:\n${conversation}` : "Recent conversation: (none)",
      `Latest student message:\n${input.message}`,
      "Return the JSON routing object now.",
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const result = await this.llm.invokeWithTimeout(
        [
          { role: "system", content: this.prompts.getAnalyzerSystemPrompt() },
          { role: "user", content: userPrompt },
        ],
        { timeoutMs: this.config.ANALYZER_TIMEOUT_MS, maxTokens: 320 },
      );
      const parsed = analysisSchema.parse(parseJsonObject(result.content));
      // Deterministic guardrails applied on top of the model's decision: small talk never
      // triggers retrieval or web search, and time-sensitive questions always get web search.
      const message = input.message.trim();
      const smallTalk = SMALL_TALK.test(message) || PERSONAL_META.test(message);
      const forcedWeb = WEB_CUES.test(message) && !smallTalk;
      const needsWeb = !smallTalk && (parsed.needsWeb || forcedWeb);
      const standaloneQuery = parsed.standaloneQuery || input.message;
      const merged: QueryAnalysis = {
        standaloneQuery,
        needsRag: input.hasCourseDocuments && !smallTalk ? parsed.needsRag : false,
        needsWeb,
        // A search query only survives when web search is actually planned for this turn.
        searchQuery: needsWeb ? parsed.searchQuery || buildFallbackSearchQuery(standaloneQuery, input.message) : "",
        intent: smallTalk ? "other" : parsed.intent,
        source: "llm",
      };
      this.cache.set(cacheKey, merged);
      return merged;
    } catch (error) {
      this.logger?.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "Query analysis failed; using deterministic fallback",
      );
      return fallback;
    }
  }
}
