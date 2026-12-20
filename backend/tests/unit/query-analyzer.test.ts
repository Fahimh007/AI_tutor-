import { describe, expect, it } from "vitest";
import {
  QueryAnalyzerService,
  buildFallbackSearchQuery,
  heuristicAnalysis,
  type AnalyzeInput,
} from "../../src/services/ai/query-analyzer.service.js";
import { LlmService } from "../../src/services/ai/llm.service.js";
import { PromptService } from "../../src/services/ai/prompt.service.js";
import { SearchQueryService, sanitizeSearchQuery } from "../../src/services/search/search-query.service.js";
import { FakeChatModel, testConfig } from "./helpers.js";

function analyzerWith(invoke: (messages: { role: string; content: string }[]) => string) {
  const config = testConfig();
  const adapter = new FakeChatModel({ invoke: (messages) => ({ content: invoke(messages) }) });
  const llm = new LlmService(config, undefined, adapter);
  const analyzer = new QueryAnalyzerService(config, llm, new PromptService());
  return { analyzer, adapter };
}

const baseInput: AnalyzeInput = {
  message: "Explain Newton's second law",
  history: [],
  summary: null,
  hasCourseDocuments: true,
};

describe("heuristicAnalysis", () => {
  it("routes textbook questions to course materials only", () => {
    const result = heuristicAnalysis(baseInput);
    expect(result.source).toBe("fallback");
    expect(result.needsRag).toBe(true);
    expect(result.needsWeb).toBe(false);
    expect(result.searchQuery).toBe("");
    expect(result.intent).toBe("conceptual");
    expect(result.standaloneQuery).toBe("Explain Newton's second law");
  });

  it("does not plan RAG when no course documents are accessible", () => {
    const result = heuristicAnalysis({ ...baseInput, hasCourseDocuments: false });
    expect(result.needsRag).toBe(false);
    expect(result.needsWeb).toBe(false);
  });

  it("detects time-sensitive questions and builds a compact search query", () => {
    for (const message of [
      "What is the latest research on room-temperature superconductors?",
      "Who won the 2026 Nobel Prize in Physics?",
      "What is the current price of lithium?",
      "Any recent news about NASA's Mars mission?",
    ]) {
      const result = heuristicAnalysis({ ...baseInput, message });
      expect(result.needsWeb, message).toBe(true);
      expect(result.intent).toBe("current_events");
      expect(result.searchQuery.length, message).toBeGreaterThan(0);
      expect(result.searchQuery.length, message).toBeLessThanOrEqual(200);
    }
  });

  it("treats greetings, thanks and meta questions as small talk with no retrieval", () => {
    for (const message of ["hello", "Thanks!", "Good morning", "ok", "What did we just discuss?", "Summarize our conversation"]) {
      const result = heuristicAnalysis({ ...baseInput, message });
      expect(result.needsRag, message).toBe(false);
      expect(result.needsWeb, message).toBe(false);
      expect(result.intent, message).toBe("other");
    }
  });

  it("resolves short follow-ups against the previous student message", () => {
    const result = heuristicAnalysis({
      ...baseInput,
      message: "Why is that?",
      history: [
        { role: "user", content: "Newton's second law says F = ma." },
        { role: "assistant", content: "That's right." },
      ],
    });
    expect(result.intent).toBe("follow_up");
    expect(result.standaloneQuery).toContain("Newton's second law says F = ma.");
    expect(result.standaloneQuery).toContain("Why is that?");
  });

  it("does not treat a long question containing 'this' as a follow-up", () => {
    const message = "Explain " + "this ".repeat(30) + "concept in detail";
    const result = heuristicAnalysis({
      ...baseInput,
      message,
      history: [{ role: "user", content: "Earlier question" }],
    });
    expect(result.standaloneQuery).toBe(message);
  });
});

describe("buildFallbackSearchQuery", () => {
  it("removes leading instruction words and filler phrases", () => {
    expect(buildFallbackSearchQuery("What is the latest AI news?", "Please tell me what is the latest AI news in simple terms")).toBe(
      "the latest AI news",
    );
    expect(buildFallbackSearchQuery("latest mars rover news", "Find latest mars rover news for me please")).toBe(
      "latest mars rover news",
    );
  });

  it("falls back to the base text when cleaning removes everything and bounds the length", () => {
    expect(buildFallbackSearchQuery("please", "please")).toBe("please");
    const long = buildFallbackSearchQuery("x".repeat(500));
    expect(long).toHaveLength(200);
  });
});

describe("QueryAnalyzerService", () => {
  it("returns the deterministic heuristic when no LLM is configured", async () => {
    const config = testConfig();
    const analyzer = new QueryAnalyzerService(config, new LlmService(config), new PromptService());
    const result = await analyzer.analyze(baseInput);
    expect(result.source).toBe("fallback");
    expect(result.needsRag).toBe(true);
  });

  it("parses fenced JSON from the routing model and merges deterministic guardrails", async () => {
    const { analyzer, adapter } = analyzerWith((messages) => {
      expect(messages[0].role).toBe("system");
      expect(messages[1].content).toContain("Latest student message:\nExplain Newton's second law");
      return [
        "```json",
        JSON.stringify({
          standaloneQuery: "Explain Newton's second law of motion",
          needsRag: true,
          needsWeb: false,
          searchQuery: "",
          intent: "conceptual",
        }),
        "```",
      ].join("\n");
    });

    const result = await analyzer.analyze(baseInput);
    expect(result).toMatchObject({
      source: "llm",
      standaloneQuery: "Explain Newton's second law of motion",
      needsRag: true,
      needsWeb: false,
      searchQuery: "",
      intent: "conceptual",
    });
    expect(adapter.invocations).toHaveLength(1);
    expect(adapter.invocations[0][0].content).toContain("routing component of an AI Tutor");
  });

  it("forces needsRag to false when the student has no accessible course documents", async () => {
    const { analyzer } = analyzerWith(() =>
      JSON.stringify({ standaloneQuery: "q", needsRag: true, needsWeb: false, searchQuery: "", intent: "conceptual" }),
    );
    const result = await analyzer.analyze({ ...baseInput, hasCourseDocuments: false });
    expect(result.source).toBe("llm");
    expect(result.needsRag).toBe(false);
  });

  it("forces web search on for time-sensitive questions even if the model says no, and synthesizes a query", async () => {
    const { analyzer } = analyzerWith(() =>
      JSON.stringify({
        standaloneQuery: "latest quantum computing breakthrough",
        needsRag: false,
        needsWeb: false,
        searchQuery: "",
        intent: "bogus-intent",
      }),
    );
    const result = await analyzer.analyze({ ...baseInput, message: "What is the latest quantum computing breakthrough?" });
    expect(result.needsWeb).toBe(true);
    expect(result.intent).toBe("other"); // invalid intent falls back via schema catch
    expect(result.searchQuery.length).toBeGreaterThan(0);
  });

  it("never lets the model trigger web search or RAG for small talk", async () => {
    const { analyzer } = analyzerWith(() =>
      JSON.stringify({ standaloneQuery: "hello", needsRag: true, needsWeb: true, searchQuery: "hello", intent: "current_events" }),
    );
    const result = await analyzer.analyze({ ...baseInput, message: "Hello!" });
    expect(result.source).toBe("llm");
    expect(result.needsWeb).toBe(false);
    expect(result.needsRag).toBe(false);
    expect(result.searchQuery).toBe("");
    expect(result.intent).toBe("other");
  });

  it("falls back to heuristics when the model output is not valid JSON or fails schema validation", async () => {
    for (const output of ["I think you should search the web.", "```json\n{ not json }\n```", '{"needsRag": "yes"}']) {
      const { analyzer } = analyzerWith(() => output);
      const result = await analyzer.analyze(baseInput);
      expect(result.source, output).toBe("fallback");
      expect(result.needsRag).toBe(true);
    }
  });

  it("falls back to heuristics when the model call throws", async () => {
    const config = testConfig();
    const adapter = new FakeChatModel({
      invoke: () => {
        throw new Error("provider down");
      },
    });
    const analyzer = new QueryAnalyzerService(config, new LlmService(config, undefined, adapter), new PromptService());
    const result = await analyzer.analyze({ ...baseInput, message: "What is the latest AI news?" });
    expect(result.source).toBe("fallback");
    expect(result.needsWeb).toBe(true);
  });

  it("caches identical analyses for 60 seconds", async () => {
    const { analyzer, adapter } = analyzerWith(() =>
      JSON.stringify({ standaloneQuery: "cached q", needsRag: true, needsWeb: false, searchQuery: "", intent: "conceptual" }),
    );
    const first = await analyzer.analyze(baseInput);
    const second = await analyzer.analyze(baseInput);
    expect(first).toEqual(second);
    expect(adapter.invocations).toHaveLength(1);
  });

  it("includes prior conversation and summary in the analyzer prompt", async () => {
    const { analyzer, adapter } = analyzerWith(() =>
      JSON.stringify({ standaloneQuery: "resolved", needsRag: true, needsWeb: false, searchQuery: "", intent: "follow_up" }),
    );
    await analyzer.analyze({
      message: "Why?",
      history: [
        { role: "user", content: "Explain inertia." },
        { role: "assistant", content: "Inertia is the resistance to changes in motion." },
      ],
      summary: "The student is studying Newton's laws.",
      hasCourseDocuments: true,
    });
    const prompt = adapter.invocations[0][1].content;
    expect(prompt).toContain("Conversation summary:\nThe student is studying Newton's laws.");
    expect(prompt).toContain("Student: Explain inertia.");
    expect(prompt).toContain("Tutor: Inertia is the resistance to changes in motion.");
  });
});

describe("SearchQueryService", () => {
  it("sanitizes control characters and strips search-operator prefixes", () => {
    expect(sanitizeSearchQuery("  site:reddit.com\u0000 latest \n AI   news  ")).toBe("reddit.com latest AI news");
    expect(sanitizeSearchQuery("filetype:pdf inurl:foo quantum notes")).toBe("pdf foo quantum notes");
    expect(sanitizeSearchQuery("a".repeat(300))).toHaveLength(220);
  });

  it("prefers the analyzer's searchQuery and anchors yearless recency queries to the current year", () => {
    const service = new SearchQueryService(testConfig({ SEARCH_MAX_QUERIES_PER_TURN: "2" }), () => new Date("2026-03-01T00:00:00Z"));
    expect(service.buildQueries({ searchQuery: "latest AI news", standaloneQuery: "x" }, "What's new?")).toEqual([
      "latest AI news 2026",
    ]);
    expect(service.buildQueries({ searchQuery: "latest AI news 2025", standaloneQuery: "x" }, "What's new?")).toEqual([
      "latest AI news 2025",
    ]);
    expect(service.buildQueries({ searchQuery: "", standaloneQuery: "Explain entropy", searchQueryExists: false } as never, "What is entropy?")).toEqual([
      "entropy",
    ]);
  });

  it("falls back to the original message and returns no query for blank input", () => {
    const service = new SearchQueryService(testConfig(), () => new Date("2026-01-01T00:00:00Z"));
    expect(service.buildQueries({ searchQuery: "", standaloneQuery: "" }, "Quantum tunnelling explained")).toEqual([
      "Quantum tunnelling explained",
    ]);
    expect(service.buildQueries({ searchQuery: "", standaloneQuery: "" }, "   ")).toEqual([]);
    expect(service.buildQueries({ searchQuery: "site:", standaloneQuery: "" }, "site:")).toEqual([]);
  });

  it("strips edge punctuation left behind after removing question words", () => {
    expect(sanitizeSearchQuery("  What is the latest AI news?!  ")).toBe("What is the latest AI news");
  });
});
