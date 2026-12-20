import type { Source } from "@ai-tutor/shared";

const MARKER_GROUP = /\[((?:\s*(?:S|W)\d+\s*)(?:,\s*(?:S|W)\d+\s*)*)\]/g;

/**
 * Server-side citation validation. The model's text is never trusted to define sources:
 * - combined markers like [S1, S2] are normalized to [S1][S2]
 * - markers that reference IDs outside the provided evidence registry are removed
 * - cited flags on the registry are set only from validated markers
 */
export function applyCitationPolicy(
  rawAnswer: string,
  registry: Source[],
): { content: string; sources: Source[]; citedIds: string[]; removedMarkers: string[] } {
  const known = new Set(registry.map((source) => source.id));
  const normalized = rawAnswer.replace(MARKER_GROUP, (_match, group: string) => {
    const ids = group
      .split(",")
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean);
    return ids.map((id) => `[${id}]`).join("");
  });

  const cited = new Set<string>();
  const removedMarkers: string[] = [];
  const cleaned = normalized.replace(/\[((?:S|W)\d+)\]/g, (match, rawId: string) => {
    const id = rawId.toUpperCase();
    if (known.has(id)) {
      cited.add(id);
      return `[${id}]`;
    }
    removedMarkers.push(match);
    return "";
  });

  // Tidy whitespace artifacts left by removed markers (e.g. "word ." or double spaces before punctuation).
  const content = cleaned
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    content,
    sources: registry.map((source) => ({ ...source, cited: cited.has(source.id) })),
    citedIds: registry.filter((source) => cited.has(source.id)).map((source) => source.id),
    removedMarkers,
  };
}

/** Extracts valid citation IDs in order of first appearance (for UI/debug helpers). */
export function extractCitationIds(content: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const match of content.matchAll(/\[((?:S|W)\d+)\]/g)) {
    const id = match[1];
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}
