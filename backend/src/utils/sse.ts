import type { Response } from "express";
import type { SseEventMap, SseEventName } from "@ai-tutor/shared";

/** Encodes one named Server-Sent Event frame. */
export function formatSseEvent<K extends SseEventName>(event: K, data: SseEventMap[K]): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function writeSseEvent<K extends SseEventName>(res: Response, event: K, data: SseEventMap[K]): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(formatSseEvent(event, data));
}

export function writeSseComment(res: Response, comment: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`: ${comment}\n\n`);
}
