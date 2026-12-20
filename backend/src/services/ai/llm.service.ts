import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import { API_ERROR_CODES, type TokenUsage } from "@ai-tutor/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError, isAbortError, upstreamError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmStreamChunk {
  content: string;
  usage?: TokenUsage;
}

export interface LlmInvokeResult {
  content: string;
  usage?: TokenUsage;
}

export interface ChatModelAdapter {
  readonly provider: string;
  readonly model: string;
  stream(messages: ChatMessage[], options?: { signal?: AbortSignal }): AsyncIterable<LlmStreamChunk>;
  invoke(
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number },
  ): Promise<LlmInvokeResult>;
}

function toLangChainMessages(messages: ChatMessage[]): BaseMessage[] {
  return messages.map((message) => {
    if (message.role === "system") return new SystemMessage(message.content);
    if (message.role === "assistant") return new AIMessage(message.content);
    return new HumanMessage(message.content);
  });
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const record = part as { type?: string; text?: unknown };
          if (typeof record.text === "string" && (record.type === "text" || record.type === undefined)) {
            return record.text;
          }
        }
        return "";
      })
      .join("");
  }
  return "";
}

function extractUsage(message: unknown): TokenUsage | undefined {
  if (!message || typeof message !== "object") return undefined;
  const record = message as {
    usage_metadata?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
    response_metadata?: { tokenUsage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } };
  };
  const meta = record.usage_metadata;
  if (meta && (meta.input_tokens !== undefined || meta.output_tokens !== undefined || meta.total_tokens !== undefined)) {
    const usage: TokenUsage = {};
    if (meta.input_tokens !== undefined) usage.inputTokens = meta.input_tokens;
    if (meta.output_tokens !== undefined) usage.outputTokens = meta.output_tokens;
    if (meta.total_tokens !== undefined) usage.totalTokens = meta.total_tokens;
    else if (usage.inputTokens !== undefined || usage.outputTokens !== undefined) {
      usage.totalTokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
    }
    return usage;
  }
  const tokenUsage = record.response_metadata?.tokenUsage;
  if (tokenUsage) {
    return {
      inputTokens: tokenUsage.promptTokens,
      outputTokens: tokenUsage.completionTokens,
      totalTokens: tokenUsage.totalTokens,
    };
  }
  return undefined;
}

interface LangChainChatModelLike {
  stream(messages: BaseMessage[], options?: Record<string, unknown>): Promise<AsyncIterable<unknown>>;
  invoke(messages: BaseMessage[], options?: Record<string, unknown>): Promise<unknown>;
}

/** Adapts any LangChain chat model to the small streaming/invoke interface used by the tutor workflow. */
export class LangChainChatAdapter implements ChatModelAdapter {
  readonly provider: string;
  readonly model: string;

  constructor(
    private readonly chatModel: LangChainChatModelLike,
    provider: string,
    model: string,
  ) {
    this.provider = provider;
    this.model = model;
  }

  async *stream(messages: ChatMessage[], options?: { signal?: AbortSignal }): AsyncIterable<LlmStreamChunk> {
    const iterable = await this.chatModel.stream(toLangChainMessages(messages), {
      signal: options?.signal,
    });
    let latestUsage: TokenUsage | undefined;
    for await (const rawChunk of iterable) {
      const chunk = rawChunk as { content?: unknown };
      const usage = extractUsage(rawChunk);
      if (usage) latestUsage = usage;
      const content = extractText(chunk.content);
      if (content) yield { content, ...(usage ? { usage } : {}) };
    }
    if (latestUsage) yield { content: "", usage: latestUsage };
  }

  async invoke(
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number },
  ): Promise<LlmInvokeResult> {
    const response = await this.chatModel.invoke(toLangChainMessages(messages), {
      signal: options?.signal,
      ...(options?.maxTokens ? { maxTokens: options.maxTokens } : {}),
    });
    const record = response as { content?: unknown };
    const usage = extractUsage(response);
    return { content: extractText(record.content), ...(usage ? { usage } : {}) };
  }
}

/** Creates the configured chat model. All LangChain provider specifics are centralized here. */
export class LlmService {
  private cached: ChatModelAdapter | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly logger?: Logger,
    private readonly override?: ChatModelAdapter | null,
  ) {}

  isConfigured(): boolean {
    if (this.override) return true;
    return this.config.llmConfigured;
  }

  getModelName(): string {
    return this.override?.model ?? this.config.LLM_MODEL ?? "unconfigured";
  }

  getProviderName(): string {
    return this.override?.provider ?? this.config.LLM_PROVIDER;
  }

  getChatModel(): ChatModelAdapter {
    if (this.override) return this.override;
    if (this.cached) return this.cached;
    if (!this.config.llmConfigured || !this.config.LLM_MODEL) {
      throw new AppError(
        503,
        API_ERROR_CODES.LLM_NOT_CONFIGURED,
        "The AI model is not configured yet. Set LLM_PROVIDER, LLM_MODEL and LLM_API_KEY (or LLM_BASE_URL) in the server environment, then restart the backend.",
      );
    }
    const { LLM_PROVIDER: provider, LLM_MODEL: model, LLM_TEMPERATURE: temperature } = this.config;
    const timeout = this.config.LLM_TIMEOUT_MS;
    const maxRetries = this.config.LLM_MAX_RETRIES;
    let chatModel: LangChainChatModelLike;
    switch (provider) {
      case "openai":
        chatModel = new ChatOpenAI({
          model,
          temperature,
          apiKey: this.config.LLM_API_KEY || "not-needed",
          timeout,
          maxRetries,
          maxTokens: this.config.LLM_MAX_OUTPUT_TOKENS,
          configuration: this.config.LLM_BASE_URL ? { baseURL: this.config.LLM_BASE_URL } : undefined,
        }) as unknown as LangChainChatModelLike;
        break;
      case "ollama":
        chatModel = new ChatOllama({
          model,
          temperature,
          baseUrl: this.config.LLM_BASE_URL || "http://localhost:11434",
          maxRetries,
        }) as unknown as LangChainChatModelLike;
        break;
      case "anthropic":
        chatModel = new ChatAnthropic({
          model,
          temperature,
          apiKey: this.config.LLM_API_KEY,
          maxTokens: this.config.LLM_MAX_OUTPUT_TOKENS ?? 4096,
          maxRetries,
        }) as unknown as LangChainChatModelLike;
        break;
      case "google":
        chatModel = new ChatGoogleGenerativeAI({
          model,
          temperature,
          apiKey: this.config.LLM_API_KEY,
          maxRetries,
        }) as unknown as LangChainChatModelLike;
        break;
      default:
        throw new AppError(503, API_ERROR_CODES.LLM_NOT_CONFIGURED, "Unsupported LLM provider.");
    }
    this.cached = new LangChainChatAdapter(chatModel, provider, model);
    this.logger?.info({ provider, model }, "Initialized LLM chat model");
    return this.cached;
  }

  /** Invokes the model with an overall timeout; maps errors to safe AppErrors. */
  async invokeWithTimeout(
    messages: ChatMessage[],
    options: { timeoutMs: number; maxTokens?: number; signal?: AbortSignal },
  ): Promise<LlmInvokeResult> {
    const model = this.getChatModel();
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
    try {
      return await model.invoke(messages, { signal, maxTokens: options.maxTokens });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (isAbortError(error) || timeoutSignal.aborted) {
        throw upstreamError("The AI model took too long to respond.", API_ERROR_CODES.LLM_TIMEOUT, {
          cause: error,
        });
      }
      throw upstreamError("The AI model request failed.", API_ERROR_CODES.LLM_ERROR, { cause: error });
    }
  }
}
