import { getEncoding, type Tiktoken } from "js-tiktoken";

let encoder: Tiktoken | null = null;

function getEncoder(): Tiktoken {
  if (!encoder) encoder = getEncoding("cl100k_base");
  return encoder;
}

/** Token count approximation using the cl100k_base tokenizer. */
export function countTokens(text: string): number {
  if (!text) return 0;
  return getEncoder().encode(text).length;
}

export function truncateToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return "";
  if (!text) return "";
  const enc = getEncoder();
  const tokens = enc.encode(text);
  if (tokens.length <= maxTokens) return text;
  // Decoding a token prefix can re-encode to slightly more tokens (BPE boundary effects), so
  // shrink the prefix until the returned text genuinely fits the requested budget.
  let limit = maxTokens;
  let decoded = enc.decode(tokens.slice(0, limit));
  while (limit > 0 && enc.encode(decoded).length > maxTokens) {
    limit -= 1;
    decoded = enc.decode(tokens.slice(0, limit));
  }
  return decoded;
}
