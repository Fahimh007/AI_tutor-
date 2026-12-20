import { SSE_EVENT_NAMES, type ChatRequest, type SseEvent, type SseEventName } from "@ai-tutor/shared";
import { ApiError, apiUrl, toApiError } from "./api";

/** Receives a discriminated `{ event, data }` object so `switch (event)` narrows `data` precisely. */
export type SseEventHandler = (message: SseEvent) => void;

const KNOWN_EVENTS = new Set<string>(SSE_EVENT_NAMES);

/**
 * Incremental Server-Sent Events parser. Feed decoded text chunks in any order;
 * incomplete frames are buffered until their terminating blank line arrives.
 * Unknown event names and malformed JSON are ignored rather than crashing the UI.
 */
export function createSseParser(onEvent: SseEventHandler) {
  let buffer = "";

  const dispatch = (block: string): void => {
    let eventName: string | null = null;
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") eventName = value;
      else if (field === "data") dataLines.push(value);
    }
    if (!eventName || dataLines.length === 0 || !KNOWN_EVENTS.has(eventName)) return;
    try {
      const data = JSON.parse(dataLines.join("\n")) as never;
      onEvent({ event: eventName as SseEventName, data } as SseEvent);
    } catch {
      // Ignore a malformed frame; the stream may still complete successfully.
    }
  };

  return {
    feed(chunk: string): void {
      // Normalise CRLF across chunk boundaries (a trailing "\r" is completed by the next chunk).
      buffer = (buffer + chunk).replace(/\r\n/g, "\n");
      let separator = buffer.indexOf("\n\n");
      while (separator !== -1) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        dispatch(block);
        separator = buffer.indexOf("\n\n");
      }
    },
    flush(): void {
      const rest = buffer.trim();
      buffer = "";
      if (rest) dispatch(rest);
    },
  };
}

export interface StreamChatOptions {
  signal?: AbortSignal;
  onEvent: SseEventHandler;
}

/**
 * POSTs a chat turn and parses the SSE response body as it arrives.
 * Rejects with ApiError for non-2xx responses and with an AbortError when cancelled.
 */
export async function streamChat(body: ChatRequest, options: StreamChatOptions): Promise<void> {
  let response: Response;
  try {
    response = await fetch(apiUrl("/chat/stream"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      credentials: "include",
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Couldn't reach the tutor service. Check your connection and try again.",
      retryable: true,
    });
  }

  if (!response.ok) throw await toApiError(response);
  if (!response.body) {
    throw new ApiError({
      status: 0,
      code: "STREAM_UNAVAILABLE",
      message: "Your browser couldn't open a streaming connection. Try a different browser or update this one.",
      retryable: false,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser(options.onEvent);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    parser.feed(decoder.decode());
    parser.flush();
  } finally {
    reader.releaseLock();
  }
}
