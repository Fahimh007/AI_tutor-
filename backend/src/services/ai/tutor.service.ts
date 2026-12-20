import {
  API_ERROR_CODES,
  type ChatRequest,
  type Message,
  type RetrievalMeta,
  type RetrievalMode,
  type SseEventMap,
  type SseEventName,
  type Source,
} from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError, badRequest, conflict, toAppError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import { titleFromMessage } from "../../utils/text.js";
import type { ConversationRepository } from "../../repositories/postgres/conversation.repository.js";
import type { MessageRepository } from "../../repositories/postgres/message.repository.js";
import type { ConversationRecord, CourseRecord, MessageRecord, UserRecord } from "../../repositories/types.js";
import type { ConversationMemoryService } from "../conversation/conversation-memory.service.js";
import type { ConversationService } from "../conversation/conversation.service.js";
import type { CourseService } from "../course/course.service.js";
import type { RetrievedPassage, RetrievalServiceLike } from "../rag/retrieval.service.js";
import type { SearchQueryService } from "../search/search-query.service.js";
import type { ProcessedWebResult } from "../search/types.js";
import type { WebSearchServiceLike } from "../search/web-search.service.js";
import { toMessageDto } from "../conversation/conversation.service.js";
import type { AnswerGeneratorService } from "./answer-generator.service.js";
import { applyCitationPolicy } from "./citation.service.js";
import type { ContextBuilderService } from "./context-builder.service.js";
import type { LlmService } from "./llm.service.js";
import type { PromptService } from "./prompt.service.js";
import type { QueryAnalyzerService } from "./query-analyzer.service.js";

export interface TutorEventSink {
  emit<K extends SseEventName>(event: K, data: SseEventMap[K]): void;
}

export class NoopEventSink implements TutorEventSink {
  emit(): void {
    // Intentionally empty: used by the non-streaming endpoint.
  }
}

export interface TutorTurnResult {
  ok: boolean;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  message: Message | null;
  sources: Source[];
  finishReason: "stop" | "aborted" | "error";
  replayed?: boolean;
  error?: AppError;
}

interface TurnState {
  conversation: ConversationRecord;
  userMessage: MessageRecord;
  assistantMessage: MessageRecord;
  question: string;
  priorMessages: MessageRecord[];
}

const ABORT_ERROR = (): AppError =>
  new AppError(499, "REQUEST_ABORTED", "The request was cancelled.", { retryable: true });

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw ABORT_ERROR();
}

function safeRetrievalMessage(error: unknown, logger?: Logger): string {
  if (error instanceof AppError) {
    if (
      error.code === API_ERROR_CODES.EMBEDDING_MISMATCH ||
      error.code === API_ERROR_CODES.KNOWLEDGE_BASE_UNAVAILABLE ||
      error.code === API_ERROR_CODES.EMBEDDING_ERROR
    ) {
      return error.message.slice(0, 400);
    }
  }
  logger?.warn(
    { err: error instanceof Error ? error.message : String(error) },
    "Course material retrieval failed",
  );
  return "Course-material search is temporarily unavailable.";
}

export class TutorService {
  constructor(
    private readonly config: Pick<
      AppConfig,
      "RETRIEVAL_MODE" | "RAG_MAX_CONTEXT_TOKENS" | "WEB_MAX_CONTEXT_TOKENS"
    >,
    private readonly llm: LlmService,
    private readonly prompts: PromptService,
    private readonly analyzer: QueryAnalyzerService,
    private readonly retrieval: RetrievalServiceLike & {
      hasAccessibleDocuments(access: Awaited<ReturnType<CourseService["getKnowledgeAccess"]>>, selectedCourseId?: string | null): Promise<boolean>;
    },
    private readonly webSearch: WebSearchServiceLike,
    private readonly searchQueries: SearchQueryService,
    private readonly contextBuilder: ContextBuilderService,
    private readonly answerGenerator: AnswerGeneratorService,
    private readonly conversations: ConversationRepository,
    private readonly conversationService: ConversationService,
    private readonly messages: MessageRepository,
    private readonly memory: ConversationMemoryService,
    private readonly courses: CourseService,
    private readonly logger?: Logger,
  ) {}

  isLlmConfigured(): boolean {
    return this.llm.isConfigured();
  }

  /** Throws a 503 LLM_NOT_CONFIGURED error when no chat model is configured. */
  assertReady(): void {
    if (!this.llm.isConfigured()) {
      throw new AppError(
        503,
        API_ERROR_CODES.LLM_NOT_CONFIGURED,
        "The AI model is not configured yet. Ask an administrator to set LLM_PROVIDER, LLM_MODEL and LLM_API_KEY (or LLM_BASE_URL), then restart the backend.",
      );
    }
  }

  /** Runs one tutor turn and emits safe, user-facing SSE events through the sink. */
  async runTurn(
    user: UserRecord,
    request: ChatRequest,
    sink: TutorEventSink,
    options: { signal?: AbortSignal } = {},
  ): Promise<TutorTurnResult> {
    this.assertReady();

    const { state } = await this.prepareTurn(user, request, sink);
    const { conversation, userMessage, assistantMessage, question, priorMessages } = state;
    const conversationId = conversation.id;
    const mode: RetrievalMode = request.retrievalMode ?? conversation.retrievalMode;
    const courseId = request.courseId !== undefined ? request.courseId : conversation.courseId;
    const signal = options.signal;
    const startedAt = Date.now();
    const timings: Record<string, number> = {};

    // Replayed idempotent duplicate: return the stored completed answer without calling the model.
    if (request.clientMessageId && !request.regenerate && assistantMessage.status === "complete" && assistantMessage.content.trim()) {
      const replayMode = assistantMessage.retrievalMode ?? mode;
      const meta = (assistantMessage.metadata.retrieval ?? null) as RetrievalMeta | null;
      sink.emit("answer_started", {});
      sink.emit("answer_chunk", { delta: assistantMessage.content });
      sink.emit("sources", { sources: assistantMessage.sources });
      sink.emit("answer_completed", {
        conversationId,
        messageId: assistantMessage.id,
        finishReason: "stop",
        retrievalMode: replayMode,
        used: { rag: Boolean(meta?.usedRag), web: Boolean(meta?.usedWeb) },
        sources: assistantMessage.sources,
      });
      return {
        ok: true,
        conversationId,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        message: toMessageDto(assistantMessage),
        sources: assistantMessage.sources,
        finishReason: "stop",
        replayed: true,
      };
    }

    let registry: Source[] = [];
    let rawContent = "";
    const warnings: string[] = [];
    const emit = <K extends SseEventName>(event: K, data: SseEventMap[K]): void => {
      try {
        sink.emit(event, data);
      } catch (error) {
        this.logger?.debug({ err: error instanceof Error ? error.message : String(error) }, "SSE emit failed");
      }
    };

    try {
      const access = await this.courses.getKnowledgeAccess(user);
      const courseRecord: CourseRecord | null = courseId ? await this.courses.assertCourseAccess(user, courseId) : null;
      const memoryContext = this.memory.buildContext(conversation, priorMessages);

      const hasCourseDocuments = await this.retrieval.hasAccessibleDocuments(access, courseId);
      const analysisStart = Date.now();
      const analysis = await this.analyzer.analyze({
        message: question,
        history: memoryContext.history,
        summary: conversation.summary,
        hasCourseDocuments,
      });
      timings.analysisMs = Date.now() - analysisStart;
      throwIfAborted(signal);

      // ----------------------------- Retrieval planning -----------------------------
      let ragPlanned = false;
      let webPlanned = false;
      if (mode === "rag") {
        ragPlanned = true;
      } else if (mode === "web") {
        webPlanned = true; // surfaced even when no provider is configured, so the UI can explain why
      } else {
        ragPlanned = hasCourseDocuments && analysis.needsRag;
        webPlanned = this.webSearch.isConfigured() && analysis.needsWeb;
      }
      let webFallbackUsed = false;

      let ragAttempted = false;
      let ragOk: boolean | null = null;
      let ragInsufficient = false;
      let reranked = false;
      let passages: RetrievedPassage[] = [];

      let webAttempted = false;
      let webOk: boolean | null = null;
      let webResults: ProcessedWebResult[] = [];

      const runWebSearch = async (): Promise<void> => {
        const queries = this.searchQueries.buildQueries(analysis, question);
        const query = queries[0] ?? "";
        webAttempted = true;
        emit("web_search_started", { query });
        const started = Date.now();
        const outcome = await this.webSearch.search(query, { signal });
        timings.webMs = Date.now() - started;
        throwIfAborted(signal);
        if (outcome.ok) {
          webOk = true;
          webResults = outcome.results;
          const message = outcome.results.length === 0 ? outcome.message : undefined;
          emit("web_search_completed", {
            ok: true,
            results: outcome.results.length,
            ...(message ? { message } : {}),
          });
        } else {
          webOk = false;
          warnings.push(outcome.message);
          emit("web_search_completed", { ok: false, results: 0, message: outcome.message });
        }
      };

      const runRag = async (): Promise<void> => {
        ragAttempted = true;
        emit("retrieval_started", { mode });
        const started = Date.now();
        try {
          const outcome = await this.retrieval.retrieve({
            query: analysis.standaloneQuery,
            access,
            selectedCourseId: courseId,
          });
          timings.retrievalMs = Date.now() - started;
          throwIfAborted(signal);
          ragOk = true;
          passages = outcome.passages;
          ragInsufficient = outcome.insufficient;
          reranked = outcome.reranked;
          const message = outcome.insufficient
            ? "No sufficiently relevant passages were found in your accessible course materials."
            : undefined;
          emit("retrieval_completed", {
            ok: true,
            passages: passages.length,
            insufficient: outcome.insufficient,
            ...(message ? { message } : {}),
          });
        } catch (error) {
          if (signal?.aborted || (error instanceof AppError && error.code === "REQUEST_ABORTED")) throw ABORT_ERROR();
          timings.retrievalMs = Date.now() - started;
          ragOk = false;
          ragInsufficient = true;
          const message = safeRetrievalMessage(error, this.logger);
          warnings.push(message);
          emit("retrieval_completed", { ok: false, passages: 0, insufficient: true, message });
        }
      };

      if (ragPlanned && webPlanned) {
        // Emit retrieval_started before web_search_started by starting RAG first.
        const ragPromise = runRag();
        const webPromise = runWebSearch();
        await ragPromise;
        await webPromise;
      } else if (ragPlanned) {
        await runRag();
      } else if (webPlanned) {
        await runWebSearch();
      }
      throwIfAborted(signal);

      // Hybrid degradation: if course materials failed or came back empty, try web search once.
      const ragNeedsHelp = ragAttempted && (ragOk === false || (ragOk === true && ragInsufficient));
      if (
        mode === "hybrid" &&
        !webPlanned &&
        ragNeedsHelp &&
        analysis.needsRag &&
        this.webSearch.isConfigured()
      ) {
        webPlanned = true;
        webFallbackUsed = true;
        await runWebSearch();
        throwIfAborted(signal);
      }

      // --------------------------------- Context & prompt ---------------------------------
      const context = this.contextBuilder.build({
        passages,
        webResults,
        ragBudgetTokens: this.config.RAG_MAX_CONTEXT_TOKENS,
        webBudgetTokens: this.config.WEB_MAX_CONTEXT_TOKENS,
      });
      registry = context.sources;
      const usedRag = context.passages.length > 0;
      const usedWeb = context.webResults.length > 0;
      const webConfigured = this.webSearch.isConfigured();
      const promptMessages = this.prompts.buildAnswerMessages({
        question,
        evidenceXml: context.evidenceXml,
        history: memoryContext.history,
        summary: conversation.summary,
        course: courseRecord ? { title: courseRecord.title, subject: courseRecord.subject } : null,
        educationLevel: user.educationLevel,
        mode,
        currentDate: new Date().toISOString().slice(0, 10),
        rag: {
          hasEvidence: usedRag,
          attempted: ragAttempted,
          failed: ragAttempted && ragOk === false,
          insufficient: ragAttempted && ragOk === true && ragInsufficient,
          skippedReason: null,
        },
        web: {
          hasEvidence: usedWeb,
          attempted: webAttempted,
          failed: webAttempted && webOk === false,
          configured: webConfigured,
          skippedReason: null,
        },
      });

      // --------------------------------- Answer streaming ---------------------------------
      emit("answer_started", {});
      const generationStart = Date.now();
      const generated = await this.answerGenerator.streamAnswer(promptMessages, {
        signal,
        onDelta: (delta) => {
          rawContent += delta;
          emit("answer_chunk", { delta });
        },
      });
      timings.generationMs = Date.now() - generationStart;

      const cited = applyCitationPolicy(generated.content, context.sources);
      // Always use the sanitized text: if the model only emitted fabricated citation markers,
      // the fallback below must not reintroduce them.
      const finalContent = cited.content.trim() || "I’m sorry, but I couldn’t produce an answer for that question. Please try rephrasing it.";
      const finalSources = cited.sources;
      const retrievalMeta: RetrievalMeta = {
        plannedRag: ragPlanned,
        plannedWeb: webPlanned,
        usedRag,
        usedWeb,
        ragOk,
        webOk,
        passages: passages.length,
        webResults: webResults.length,
        insufficient: ragAttempted ? ragInsufficient : false,
        reranked,
        warnings: [...new Set(warnings)],
      };
      timings.totalMs = Date.now() - startedAt;
      const metadata = {
        usage: generated.usage,
        latencyMs: timings,
        retrieval: retrievalMeta,
        decision: {
          analysisSource: analysis.source,
          intent: analysis.intent,
          needsRag: analysis.needsRag,
          needsWeb: analysis.needsWeb,
          webFallback: webFallbackUsed,
          removedCitationMarkers: cited.removedMarkers.length,
        },
        model: this.llm.getModelName(),
      };
      const saved = await this.messages.updateAssistant(assistantMessage.id, {
        content: finalContent,
        status: "complete",
        sources: finalSources,
        metadata,
        retrievalMode: mode,
        courseId,
      });
      const savedMessage = saved ?? assistantMessage;
      emit("sources", { sources: finalSources });
      emit("answer_completed", {
        conversationId,
        messageId: assistantMessage.id,
        finishReason: "stop",
        retrievalMode: mode,
        used: { rag: usedRag, web: usedWeb },
        sources: finalSources,
      });
      await this.memory.refreshSummaryIfNeeded(conversationId);
      return {
        ok: true,
        conversationId,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        message: toMessageDto({ ...savedMessage, metadata }),
        sources: finalSources,
        finishReason: "stop",
      };
    } catch (error) {
      const aborted = Boolean(signal?.aborted) || (error instanceof AppError && error.code === "REQUEST_ABORTED");
      const appError = aborted ? ABORT_ERROR() : toAppError(error);
      if (!aborted) {
        this.logger?.error(
          { err: error instanceof Error ? error.message : String(error), conversationId },
          "Tutor turn failed",
        );
      }
      const partial = rawContent
        ? applyCitationPolicy(rawContent, registry)
        : { content: "", sources: registry.map((source) => ({ ...source, cited: false })) };
      timings.totalMs = Date.now() - startedAt;
      const failureMeta = {
        latencyMs: timings,
        retrieval: {
          plannedRag: false,
          plannedWeb: false,
          usedRag: false,
          usedWeb: false,
          ragOk: null,
          webOk: null,
          passages: 0,
          webResults: 0,
          insufficient: false,
          reranked: false,
          warnings: [...new Set(warnings)],
        },
        error: { code: appError.code, message: appError.message },
        model: this.llm.getModelName(),
      };
      let savedMessage: MessageRecord | null = null;
      try {
        savedMessage = await this.messages.updateAssistant(assistantMessage.id, {
          content: aborted ? partial.content || rawContent.trim() : partial.content || rawContent.trim(),
          status: aborted ? "cancelled" : "error",
          sources: partial.sources,
          metadata: failureMeta,
        });
      } catch (persistError) {
        this.logger?.error({ err: persistError, conversationId }, "Failed to persist failed assistant message");
      }
      if (!aborted) {
        emit("error", { code: appError.code, message: appError.message, retryable: appError.retryable });
      }
      return {
        ok: false,
        conversationId,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        message: savedMessage ? toMessageDto(savedMessage) : null,
        sources: partial.sources,
        finishReason: aborted ? "aborted" : "error",
        error: appError,
      };
    }
  }

  /**
   * Creates or reuses the conversation, user message and assistant placeholder, and emits the
   * initial `conversation` event. Regenerate replaces trailing assistant messages for the last
   * user question; retries with the same clientMessageId reuse the existing user message.
   */
  private async prepareTurn(
    user: UserRecord,
    request: ChatRequest,
    sink: TutorEventSink,
  ): Promise<{ state: TurnState; isNew: boolean }> {
    const emit = <K extends SseEventName>(event: K, data: SseEventMap[K]): void => {
      try {
        sink.emit(event, data);
      } catch {
        // Connection closed; caller's abort handling will stop the turn.
      }
    };
    if (request.regenerate) {
      if (!request.conversationId) throw badRequest("conversationId is required to regenerate an answer.");
      const conversation = await this.conversationService.getOwned(user, request.conversationId);
      const courseId = request.courseId !== undefined ? request.courseId : conversation.courseId;
      if (courseId) await this.courses.assertCourseAccess(user, courseId);
      const mode = request.retrievalMode ?? conversation.retrievalMode;
      const all = await this.messages.listByConversation(conversation.id);
      let lastUserIndex = -1;
      for (let i = all.length - 1; i >= 0; i -= 1) {
        if (all[i].role === "user") {
          lastUserIndex = i;
          break;
        }
      }
      if (lastUserIndex < 0) throw badRequest("There is no question to regenerate yet.");
      const userMessage = all[lastUserIndex];
      for (const trailing of all.slice(lastUserIndex + 1)) {
        await this.messages.delete(trailing.id);
      }
      const assistantMessage = await this.messages.create({
        conversationId: conversation.id,
        role: "assistant",
        content: "",
        status: "error",
        retrievalMode: mode,
        courseId,
      });
      const updatedConversation =
        (await this.conversations.update(conversation.id, {
          retrievalMode: mode,
          courseId,
        })) ?? conversation;
      await this.conversations.touchLastMessage(conversation.id);
      emit("conversation", {
        conversationId: conversation.id,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        title: updatedConversation.title,
        isNew: false,
      });
      return {
        isNew: false,
        state: {
          conversation: updatedConversation,
          userMessage,
          assistantMessage,
          question: userMessage.content,
          priorMessages: all.slice(0, lastUserIndex),
        },
      };
    }

    const messageText = request.message?.trim();
    if (!messageText) throw badRequest("Message is required.");

    // Existing conversation path (follow-up, retry, or duplicate submission).
    if (request.conversationId) {
      const conversation = await this.conversationService.getOwned(user, request.conversationId);
      const courseId = request.courseId !== undefined ? request.courseId : conversation.courseId;
      if (courseId) await this.courses.assertCourseAccess(user, courseId);
      const mode = request.retrievalMode ?? conversation.retrievalMode;
      const all = await this.messages.listByConversation(conversation.id);

      if (request.clientMessageId) {
        const existing = all.find((m) => m.clientMessageId === request.clientMessageId);
        if (existing) {
          const index = all.findIndex((m) => m.id === existing.id);
          const trailing = all.slice(index + 1);
          if (trailing.some((m) => m.role === "user")) {
            throw conflict("This message was already sent earlier in the conversation.");
          }
          const completedAssistant = trailing.find((m) => m.role === "assistant" && m.status === "complete" && m.content.trim());
          if (completedAssistant) {
            emit("conversation", {
              conversationId: conversation.id,
              userMessageId: existing.id,
              assistantMessageId: completedAssistant.id,
              title: conversation.title,
              isNew: false,
            });
            return {
              isNew: false,
              state: {
                conversation,
                userMessage: existing,
                assistantMessage: completedAssistant,
                question: existing.content,
                priorMessages: all.slice(0, index),
              },
            };
          }
          // Retry after an error/cancel: replace trailing assistant placeholders.
          for (const item of trailing) {
            if (item.role === "assistant") await this.messages.delete(item.id);
          }
          const assistantMessage = await this.messages.create({
            conversationId: conversation.id,
            role: "assistant",
            content: "",
            status: "error",
            retrievalMode: mode,
            courseId,
          });
          const updatedConversation =
            (await this.conversations.update(conversation.id, { retrievalMode: mode, courseId })) ?? conversation;
          await this.conversations.touchLastMessage(conversation.id);
          emit("conversation", {
            conversationId: conversation.id,
            userMessageId: existing.id,
            assistantMessageId: assistantMessage.id,
            title: updatedConversation.title,
            isNew: false,
          });
          return {
            isNew: false,
            state: {
              conversation: updatedConversation,
              userMessage: existing,
              assistantMessage,
              question: existing.content,
              priorMessages: all.slice(0, index),
            },
          };
        }
      }

      const userMessage = await this.createUserMessageWithRetry(conversation.id, messageText, {
        clientMessageId: request.clientMessageId,
        retrievalMode: mode,
        courseId,
      });
      const assistantMessage = await this.messages.create({
        conversationId: conversation.id,
        role: "assistant",
        content: "",
        status: "error",
        retrievalMode: mode,
        courseId,
      });
      const updatedConversation =
        (await this.conversations.update(conversation.id, { retrievalMode: mode, courseId })) ?? conversation;
      await this.conversations.touchLastMessage(conversation.id);
      emit("conversation", {
        conversationId: conversation.id,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        title: updatedConversation.title,
        isNew: false,
      });
      return {
        isNew: false,
        state: {
          conversation: updatedConversation,
          userMessage,
          assistantMessage,
          question: messageText,
          priorMessages: all,
        },
      };
    }

    // New conversation path.
    const courseId = request.courseId ?? null;
    if (courseId) await this.courses.assertCourseAccess(user, courseId);
    const mode = request.retrievalMode ?? this.config.RETRIEVAL_MODE;
    const conversation = await this.conversations.create({
      userId: user.id,
      courseId,
      retrievalMode: mode,
      title: titleFromMessage(messageText),
    });
    const userMessage = await this.createUserMessageWithRetry(conversation.id, messageText, {
      clientMessageId: request.clientMessageId,
      retrievalMode: mode,
      courseId,
    });
    const assistantMessage = await this.messages.create({
      conversationId: conversation.id,
      role: "assistant",
      content: "",
      status: "error",
      retrievalMode: mode,
      courseId,
    });
    await this.conversations.touchLastMessage(conversation.id);
    emit("conversation", {
      conversationId: conversation.id,
      userMessageId: userMessage.id,
      assistantMessageId: assistantMessage.id,
      title: conversation.title,
      isNew: true,
    });
    return {
      isNew: true,
      state: {
        conversation,
        userMessage,
        assistantMessage,
        question: messageText,
        priorMessages: [],
      },
    };
  }

  private async createUserMessageWithRetry(
    conversationId: string,
    content: string,
    extra: { clientMessageId?: string; retrievalMode: RetrievalMode; courseId: string | null },
  ): Promise<MessageRecord> {
    try {
      return await this.messages.create({
        conversationId,
        role: "user",
        content,
        status: "complete",
        clientMessageId: extra.clientMessageId ?? null,
        retrievalMode: extra.retrievalMode,
        courseId: extra.courseId,
      });
    } catch (error) {
      // Concurrent duplicate submission with the same clientMessageId: reuse the stored message.
      if (extra.clientMessageId && error && typeof error === "object" && (error as { code?: string }).code === "23505") {
        const existing = await this.messages.findByClientMessageId(conversationId, extra.clientMessageId);
        if (existing) return existing;
      }
      throw error;
    }
  }
}
