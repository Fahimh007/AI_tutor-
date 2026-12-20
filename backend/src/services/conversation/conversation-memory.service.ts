import type { AppConfig } from "../../config/env.js";
import type { Logger } from "../../utils/logger.js";
import type { ConversationRepository } from "../../repositories/postgres/conversation.repository.js";
import type { MessageRepository } from "../../repositories/postgres/message.repository.js";
import type { ConversationRecord, MessageRecord } from "../../repositories/types.js";
import type { ChatMessage, LlmService } from "../ai/llm.service.js";
import type { PromptService } from "../ai/prompt.service.js";

export interface ConversationMemoryContext {
  history: ChatMessage[];
  summary: string | null;
  summaryUpto: number;
}

/**
 * Conversation memory lives entirely in PostgreSQL (messages + optional rolling summary),
 * separate from the Chroma knowledge base. The prompt receives a rolling summary plus the
 * most recent window of messages.
 */
export class ConversationMemoryService {
  private readonly windowSize: number;
  private readonly summaryTrigger: number;
  private readonly summaryTimeoutMs: number;

  constructor(
    config: Pick<AppConfig, "CONVERSATION_WINDOW_MESSAGES" | "CONVERSATION_SUMMARY_TRIGGER" | "SUMMARY_TIMEOUT_MS">,
    private readonly conversations: ConversationRepository,
    private readonly messages: MessageRepository,
    private readonly llm: LlmService,
    private readonly prompts: PromptService,
    private readonly logger?: Logger,
  ) {
    this.windowSize = config.CONVERSATION_WINDOW_MESSAGES;
    this.summaryTrigger = config.CONVERSATION_SUMMARY_TRIGGER;
    this.summaryTimeoutMs = config.SUMMARY_TIMEOUT_MS;
  }

  /**
   * Builds prompt memory from messages that precede the current turn.
   * Messages with error/cancelled assistant status are excluded from the window.
   */
  buildContext(conversation: ConversationRecord, priorMessages: MessageRecord[]): ConversationMemoryContext {
    const usable = priorMessages.filter(
      (message) => !(message.role === "assistant" && message.status !== "complete" && message.content.trim() === ""),
    );
    const history = usable.slice(-this.windowSize).map((message) => ({
      role: message.role,
      content: message.content,
    })) as ChatMessage[];
    return {
      history,
      summary: conversation.summary,
      summaryUpto: conversation.summaryUpto,
    };
  }

  /** Number of prior messages that fall outside the verbatim window. */
  private olderCount(totalMessages: number): number {
    return Math.max(0, totalMessages - this.windowSize);
  }

  /**
   * Refreshes the rolling summary when at least SUMMARY_TRIGGER older messages are uncovered.
   * Never throws: a failed summary update leaves the previous summary untouched.
   */
  async refreshSummaryIfNeeded(conversationId: string): Promise<boolean> {
    try {
      const conversation = await this.conversations.findById(conversationId);
      if (!conversation) return false;
      const all = (await this.messages.listByConversation(conversationId)).filter(
        (message) => message.content.trim().length > 0 && (message.role === "user" || message.status === "complete"),
      );
      const older = this.olderCount(all.length);
      const uncovered = older - conversation.summaryUpto;
      if (older <= 0 || uncovered < this.summaryTrigger) return false;
      if (!this.llm.isConfigured()) return false;

      const startIndex = Math.max(0, conversation.summaryUpto);
      // Bound the transcript so summarization stays cheap even for very long conversations.
      const sliceStart = Math.max(startIndex, older - 24);
      const transcript = all
        .slice(sliceStart, older)
        .map((message) => `${message.role === "assistant" ? "Tutor" : "Student"}: ${message.content.slice(0, 1500)}`)
        .join("\n\n");
      const userPrompt = [
        conversation.summary ? `Existing summary:\n${conversation.summary}` : "Existing summary: (none)",
        `New messages to fold into the updated summary:\n${transcript}`,
        "Write the updated rolling summary now.",
      ].join("\n\n");
      const result = await this.llm.invokeWithTimeout(
        [
          { role: "system", content: this.prompts.getSummarySystemPrompt() },
          { role: "user", content: userPrompt },
        ],
        { timeoutMs: this.summaryTimeoutMs, maxTokens: 320 },
      );
      const summary = result.content.replace(/\s+/g, " ").trim().slice(0, 4000);
      if (!summary) return false;
      await this.conversations.updateSummary(conversationId, summary, older);
      return true;
    } catch (error) {
      this.logger?.warn(
        { conversationId, err: error instanceof Error ? error.message : String(error) },
        "Rolling summary refresh failed; continuing with previous memory",
      );
      return false;
    }
  }
}
