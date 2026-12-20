import type { Request, Response } from "express";
import type { ChatRequest, ChatResponse, SseEventMap, SseEventName } from "@ai-tutor/shared";
import type { AppContainer } from "../container.js";
import { NoopEventSink, type TutorEventSink } from "../services/ai/tutor.service.js";
import { toAppError } from "../utils/errors.js";
import { writeSseComment, writeSseEvent } from "../utils/sse.js";

const HEARTBEAT_MS = 15_000;

export class ChatController {
  constructor(private readonly container: AppContainer) {}

  /** POST /api/chat — non-streaming convenience endpoint returning the final assistant message. */
  chat = async (req: Request, res: Response): Promise<void> => {
    this.container.tutorService.assertReady();
    const result = await this.container.tutorService.runTurn(
      req.user!,
      req.body as ChatRequest,
      new NoopEventSink(),
    );
    if (!result.ok) throw result.error;
    const body: ChatResponse = {
      conversationId: result.conversationId,
      userMessageId: result.userMessageId,
      assistantMessageId: result.assistantMessageId,
      message: result.message!,
      sources: result.sources,
    };
    res.json(body);
  };

  /** POST /api/chat/stream — Server-Sent Events with status, deltas, sources and completion. */
  stream = async (req: Request, res: Response): Promise<void> => {
    // Configuration errors are returned as a normal JSON 503 before the stream starts.
    this.container.tutorService.assertReady();

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const abortController = new AbortController();
    let finished = false;
    res.on("close", () => {
      if (!finished) abortController.abort();
    });

    const sink: TutorEventSink = {
      emit: <K extends SseEventName>(event: K, data: SseEventMap[K]) => {
        writeSseEvent(res, event, data);
      },
    };
    const heartbeat = setInterval(() => writeSseComment(res, "keep-alive"), HEARTBEAT_MS);
    heartbeat.unref?.();

    try {
      await this.container.tutorService.runTurn(req.user!, req.body as ChatRequest, sink, {
        signal: abortController.signal,
      });
    } catch (error) {
      const appError = toAppError(error);
      if (!res.writableEnded) {
        writeSseEvent(res, "error", {
          code: appError.code,
          message: appError.message,
          retryable: appError.retryable,
        });
      }
    } finally {
      finished = true;
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  };
}
