import { createHash } from "node:crypto";

/** Normalizes unicode, line endings and removes invisible/control characters. */
export function normalizeUnicode(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
}

/** Cleans extracted document text: normalizes unicode, trims lines, collapses repeated whitespace. */
export function cleanText(input: string): string {
  const normalized = normalizeUnicode(input);
  return normalized
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").replace(/ +$/g, "").trimStart())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function collapseWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** Truncates with an ellipsis character so UI copy stays typographically consistent. */
export function truncateText(input: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (input.length <= maxLength) return input;
  return `${input.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function titleFromMessage(message: string, maxLength = 60): string {
  const normalized = collapseWhitespace(normalizeUnicode(message));
  if (!normalized) return "New conversation";
  return truncateText(normalized, maxLength);
}

function tokenizeForShingles(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function buildShingles(text: string, size = 3): Set<string> {
  const tokens = tokenizeForShingles(text);
  const shingles = new Set<string>();
  if (tokens.length === 0) return shingles;
  if (tokens.length < size) {
    shingles.add(tokens.join(" "));
    return shingles;
  }
  for (let i = 0; i <= tokens.length - size; i += 1) {
    shingles.add(tokens.slice(i, i + size).join(" "));
  }
  return shingles;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const item of small) {
    if (large.has(item)) intersection += 1;
  }
  return intersection / (a.size + b.size - intersection);
}

export function isNearDuplicate(a: string, b: string, threshold = 0.9): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) * 0.6) return false;
  return jaccardSimilarity(buildShingles(a), buildShingles(b)) >= threshold;
}

export function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, " ");
}

/** Neutralizes closing/opening evidence delimiters so retrieved text cannot break out of its block. */
export function neutralizeDelimiters(value: string): string {
  return value.replace(/<\s*\/?\s*(source|evidence)\b[^>]*>/gi, (match) => match.replace(/</g, "‹").replace(/>/g, "›"));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
