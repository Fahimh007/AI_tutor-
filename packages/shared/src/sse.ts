import type { Source } from "./chat.js";
import type { ConversationCreatedEvent } from "./chat.js";
import type { RetrievalMode } from "./retrieval.js";

/**
 * Server-Sent Events emitted by POST /api/chat/stream.
 * Only safe, user-facing status information is exposed — never hidden reasoning.
 */
export interface SseEventMap {
  conversation: ConversationCreatedEvent;
  retrieval_started: { mode: RetrievalMode };
  retrieval_completed: {
    ok: boolean;
    passages: number;
    insufficient: boolean;
    message?: string;
  };
  web_search_started: { query: string };
  web_search_completed: { ok: boolean; results: number; message?: string };
  answer_started: Record<string, never>;
  answer_chunk: { delta: string };
  sources: { sources: Source[] };
  answer_completed: {
    conversationId: string;
    messageId: string;
    finishReason: "stop" | "aborted";
    retrievalMode: RetrievalMode;
    used: { rag: boolean; web: boolean };
    sources: Source[];
  };
  error: { code: string; message: string; retryable: boolean };
}

export type SseEventName = keyof SseEventMap;

export type SseEvent = {
  [K in SseEventName]: { event: K; data: SseEventMap[K] };
}[SseEventName];

export const SSE_EVENT_NAMES: SseEventName[] = [
  "conversation",
  "retrieval_started",
  "retrieval_completed",
  "web_search_started",
  "web_search_completed",
  "answer_started",
  "answer_chunk",
  "sources",
  "answer_completed",
  "error",
];
