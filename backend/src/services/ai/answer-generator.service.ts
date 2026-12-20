import { API_ERROR_CODES, type TokenUsage } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { API_ERROR_CODES as CODES } from "@ai-tutor/shared";
import { AppError, upstreamError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import type { ChatMessage, LlmService } from "./llm.service.js";

export interface AnswerStreamOptions {
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}

export interface AnswerStreamResult {
  content: string;
  usage?: TokenUsage;
}

/**
 * Streams the tutor's answer through the configured LangChain chat model.
 * Client cancellation is surfaced as REQUEST_ABORTED; timeouts/upstream failures become
 * safe, retryable AppErrors without leaking provider payloads.
 */
export class AnswerGeneratorService {
  constructor(
    private readonly config: Pick<AppConfig, "LLM_TIMEOUT_MS">,
    private readonly llm: LlmService,
    private readonly logger?: Logger,
  ) {}

  async streamAnswer(messages: ChatMessage[], options: AnswerStreamOptions): Promise<AnswerStreamResult> {
    const model = this.llm.getChatModel();
    const timeoutController = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, this.config.LLM_TIMEOUT_MS);
    timer.unref?.();
    const signal = options.signal ? AbortSignal.any([options.signal, timeoutController.signal]) : timeoutController.signal;

    let content = "";
    let usage: TokenUsage | undefined;
    try {
      for await (const chunk of model.stream(messages, { signal })) {
        if (options.signal?.aborted) break;
        if (chunk.content) {
          content += chunk.content;
          options.onDelta(chunk.content);
        }
        if (chunk.usage) usage = chunk.usage;
      }
      if (options.signal?.aborted) {
        throw new AppError(499, "REQUEST_ABORTED", "The request was cancelled.", { retryable: true });
      }
      return { content, ...(usage ? { usage } : {}) };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (options.signal?.aborted) {
        throw new AppError(499, "REQUEST_ABORTED", "The request was cancelled.", { retryable: true, cause: error });
      }
      if (timedOut) {
        throw upstreamError("The AI model took too long to respond. Please try again.", CODES.LLM_TIMEOUT, {
          cause: error,
        });
      }
      this.logger?.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "Answer stream failed",
      );
      throw upstreamError("The AI model request failed. Please try again.", API_ERROR_CODES.LLM_ERROR, {
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
