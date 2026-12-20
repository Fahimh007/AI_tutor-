import { describe, expect, it } from "vitest";
import type { RagSource, Source, WebSource } from "@ai-tutor/shared";
import { applyCitationPolicy, extractCitationIds } from "../../src/services/ai/citation.service.js";

function makeRegistry(): Source[] {
  const doc: RagSource = {
    id: "S1",
    type: "document",
    title: "Physics 101 Notes",
    documentId: "doc-1",
    pageNumber: 3,
    sectionTitle: "Newton's Second Law",
    courseId: "course-1",
    subject: "Physics",
    snippet: "Force equals mass times acceleration.",
    cited: false,
  };
  const doc2: RagSource = {
    ...doc,
    id: "S2",
    title: "Physics 101 Notes",
    pageNumber: null,
    sectionTitle: null,
    snippet: "Friction opposes relative motion.",
  };
  const web: WebSource = {
    id: "W1",
    type: "web",
    title: "Newton's laws of motion — NASA",
    url: "https://science.nasa.gov/newton-laws/",
    domain: "science.nasa.gov",
    publishedDate: "2024-06-01",
    snippet: "Newton's laws describe the relationship between motion and forces.",
    cited: false,
  };
  return [doc, doc2, web];
}

describe("applyCitationPolicy", () => {
  it("normalizes grouped markers into individual validated markers and flags cited sources", () => {
    const result = applyCitationPolicy(
      "Acceleration grows with force [S1, W1] and friction opposes motion [ S2 , S1 ].",
      makeRegistry(),
    );

    expect(result.content).toBe("Acceleration grows with force [S1][W1] and friction opposes motion [S2][S1].");
    expect(result.citedIds).toEqual(["S1", "S2", "W1"]);
    expect(result.removedMarkers).toEqual([]);
    expect(result.sources.map((source) => [source.id, source.cited])).toEqual([
      ["S1", true],
      ["S2", true],
      ["W1", true],
    ]);
  });

  it("removes hallucinated citation IDs and tidies the surrounding whitespace", () => {
    const result = applyCitationPolicy(
      "Gravity accelerates objects at about 9.8 m/s² [S7]. Some claim heavier objects fall faster [W4].",
      makeRegistry(),
    );

    expect(result.content).toBe("Gravity accelerates objects at about 9.8 m/s². Some claim heavier objects fall faster.");
    expect(result.removedMarkers).toEqual(["[S7]", "[W4]"]);
    expect(result.citedIds).toEqual([]);
    expect(result.sources.every((source) => source.cited === false)).toBe(true);
  });

  it("drops fabricated IDs from mixed groups but keeps the valid ones", () => {
    const result = applyCitationPolicy("Combined effect [S1, W9, S2].", makeRegistry());
    expect(result.content).toBe("Combined effect [S1][S2].");
    expect(result.removedMarkers).toEqual(["[W9]"]);
    expect(result.citedIds).toEqual(["S1", "S2"]);
  });

  it("does not mutate the registry passed in", () => {
    const registry = makeRegistry();
    const result = applyCitationPolicy("Only [S1].", registry);
    expect(registry.every((source) => source.cited === false)).toBe(true);
    expect(result.sources[0].cited).toBe(true);
  });

  it("leaves plain text untouched when no markers are present", () => {
    const result = applyCitationPolicy("A plain explanation with no sources.", makeRegistry());
    expect(result.content).toBe("A plain explanation with no sources.");
    expect(result.citedIds).toEqual([]);
    expect(result.sources).toHaveLength(3);
  });

  it("returns empty content when the model only produced fabricated markers", () => {
    const result = applyCitationPolicy("[S9] [W2]", makeRegistry());
    expect(result.content).toBe("");
    expect(result.removedMarkers).toEqual(["[S9]", "[W2]"]);
  });

  it("keeps citation-like text that is not a valid marker", () => {
    const result = applyCitationPolicy("Array indexing like [Sx] or [1] is unrelated.", makeRegistry());
    expect(result.content).toBe("Array indexing like [Sx] or [1] is unrelated.");
  });
});

describe("extractCitationIds", () => {
  it("lists unique valid IDs in order of first appearance", () => {
    expect(extractCitationIds("A [W1] B [S2] C [W1] D [S3]")).toEqual(["W1", "S2", "S3"]);
  });

  it("returns an empty array for text without markers", () => {
    expect(extractCitationIds("nothing here")).toEqual([]);
  });
});
