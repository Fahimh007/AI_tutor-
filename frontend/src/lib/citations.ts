/**
 * Turns citation markers in tutor answers (`[S1]`, `[W2]`, `[S1, S3]`) into internal
 * markdown links (`[S1](#cite-S1)`) that the renderer draws as citation chips.
 *
 * Rules:
 * - Only markers whose ids exist in the server-provided source registry are linked.
 *   Anything else (e.g. a fabricated `[S9]`) is left untouched for the reader to see
 *   as plain text; the backend already strips unknown markers before persisting.
 * - Fenced code blocks and inline code spans are never modified.
 * - Existing markdown links (`[S1](https://…)`) are left alone.
 * - When no valid ids are supplied yet (e.g. while the answer is still streaming and
 *   sources haven't arrived), the text is returned unchanged.
 */
export function linkifyCitations(markdown: string, validIds: ReadonlySet<string>): string {
  if (validIds.size === 0 || !markdown.includes("[")) return markdown;

  const lines = markdown.split("\n");
  const output: string[] = [];
  let fence: string | null = null;

  const transformSegment = (segment: string): string =>
    segment.replace(/\[((?:S|W)\d+(?:\s*,\s*(?:S|W)\d+)*)\](?!\()/g, (match, group: string) => {
      const ids = group
        .split(",")
        .map((id) => id.trim())
        .filter((id) => validIds.has(id));
      if (ids.length === 0) return match;
      return ids.map((id) => `[${id}](#cite-${id})`).join("");
    });

  for (const line of lines) {
    const trimmed = line.trimStart();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence === null) {
        fence = marker;
      } else if (fence === marker) {
        fence = null;
      }
      output.push(line);
      continue;
    }
    if (fence !== null) {
      output.push(line);
      continue;
    }
    // Split into inline-code and non-code segments; only transform the latter.
    const parts = line.split(/(`+[^`]*`+)/g);
    output.push(parts.map((part, index) => (index % 2 === 1 ? part : transformSegment(part))).join(""));
  }

  return output.join("\n");
}

/** Removes all citation markers, e.g. for partial answers that failed before sources were resolved. */
export function stripCitationMarkers(text: string): string {
  return text
    .replace(/\s*\[(?:S|W)\d+(?:\s*,\s*(?:S|W)\d+)*\](?!\()/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** Extracts `[S1]`-style ids from text (used for tests and quick diagnostics). */
export function extractCitationIds(text: string): string[] {
  const ids = new Set<string>();
  for (const match of text.matchAll(/\[((?:S|W)\d+)\]/g)) ids.add(match[1]);
  return [...ids];
}
