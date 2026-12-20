import { create } from "zustand";
import type {
  ChatRequest,
  ConversationDetail,
  ConversationSummary,
  Message,
  MessageStatus,
  RetrievalMeta,
  RetrievalMode,
  Source,
} from "@ai-tutor/shared";
import { api, ApiError, errorMessage, isAbortError } from "../lib/api";
import { pluralize, truncate } from "../lib/format";
import { streamChat } from "../lib/sse";

/* --------------------------------- Types --------------------------------- */

export type TrailStatus = "running" | "ok" | "empty" | "failed";

export interface TrailStep {
  id: "rag" | "web";
  kind: "retrieval" | "web";
  status: TrailStatus;
  label: string;
  detail?: string;
  count?: number;
}

export interface TurnError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface StreamingTurn {
  conversationId: string | null;
  userMessageId: string | null;
  assistantMessageId: string | null;
  clientMessageId: string;
  question: string;
  regenerate: boolean;
  mode: RetrievalMode;
  courseId: string | null;
  phase: "connecting" | "thinking" | "answering";
  answer: string;
  trail: TrailStep[];
  sources: Source[];
  error: TurnError | null;
  finishReason: "stop" | "aborted" | null;
  /** True once the turn has ended (with an error bubble that stays until retried or dismissed). */
  done: boolean;
  startedAt: number;
}

type ConversationsStatus = "idle" | "loading" | "ready" | "error";
type DetailStatus = "idle" | "loading" | "ready" | "error";

interface ChatState {
  conversations: ConversationSummary[];
  conversationsStatus: ConversationsStatus;
  conversationsError: string | null;
  activeConversationId: string | null;
  detail: ConversationDetail | null;
  detailStatus: DetailStatus;
  detailError: string | null;
  streaming: StreamingTurn | null;

  loadConversations: () => Promise<void>;
  loadConversation: (id: string) => Promise<void>;
  startNewConversation: () => void;
  sendMessage: (input: { message: string; courseId: string | null; mode: RetrievalMode }) => Promise<void>;
  regenerate: (options?: { mode?: RetrievalMode; courseId?: string | null }) => Promise<void>;
  retryFailedTurn: () => Promise<void>;
  dismissFailedTurn: () => void;
  stop: () => void;
  deleteConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  reset: () => void;
}

/* -------------------------------- Helpers -------------------------------- */

let activeController: AbortController | null = null;

function newClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function patchTurn(turnId: string, patch: Partial<StreamingTurn>): void {
  useChatStore.setState((state) => {
    if (!state.streaming || state.streaming.clientMessageId !== turnId) return {};
    return { streaming: { ...state.streaming, ...patch } };
  });
}

function upsertTrail(turnId: string, step: TrailStep): void {
  useChatStore.setState((state) => {
    const turn = state.streaming;
    if (!turn || turn.clientMessageId !== turnId) return {};
    const exists = turn.trail.some((item) => item.id === step.id);
    return {
      streaming: {
        ...turn,
        trail: exists ? turn.trail.map((item) => (item.id === step.id ? step : item)) : [...turn.trail, step],
      },
    };
  });
}

function metaFromTurn(turn: StreamingTurn): RetrievalMeta {
  const rag = turn.trail.find((step) => step.kind === "retrieval");
  const web = turn.trail.find((step) => step.kind === "web");
  const warnings = [rag?.detail, web?.detail].filter((value): value is string => Boolean(value));
  return {
    plannedRag: Boolean(rag),
    plannedWeb: Boolean(web),
    usedRag: rag?.status === "ok",
    usedWeb: web?.status === "ok",
    ragOk: rag ? rag.status !== "failed" : null,
    webOk: web ? web.status !== "failed" : null,
    passages: rag?.count ?? 0,
    webResults: web?.count ?? 0,
    insufficient: rag?.status === "empty",
    reranked: false,
    warnings,
  };
}

/** Builds optimistic messages when refreshing the conversation from the server is not possible. */
function optimisticMessages(turn: StreamingTurn, status: MessageStatus): { user: Message | null; assistant: Message } {
  const conversationId = turn.conversationId ?? "";
  const nowIso = new Date().toISOString();
  const user: Message | null = turn.regenerate
    ? null
    : {
        id: turn.userMessageId ?? `optimistic-user-${turn.clientMessageId}`,
        conversationId,
        role: "user",
        content: turn.question,
        status: "complete",
        clientMessageId: turn.clientMessageId,
        retrievalMode: turn.mode,
        courseId: turn.courseId,
        sources: [],
        metadata: {},
        createdAt: new Date(turn.startedAt).toISOString(),
      };
  const assistant: Message = {
    id: turn.assistantMessageId ?? `optimistic-assistant-${turn.clientMessageId}`,
    conversationId,
    role: "assistant",
    content: turn.answer,
    status,
    clientMessageId: null,
    retrievalMode: turn.mode,
    courseId: turn.courseId,
    sources: turn.sources,
    metadata: { retrieval: metaFromTurn(turn) },
    createdAt: nowIso,
  };
  return { user, assistant };
}

function titleFromQuestion(question: string): string {
  const clean = question.replace(/\s+/g, " ").trim();
  if (clean.length <= 60) return clean || "New conversation";
  const cut = clean.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/* --------------------------- Stream orchestration -------------------------- */

async function refreshConversationList(): Promise<void> {
  try {
    const { items } = await api.conversations.list();
    useChatStore.setState({ conversations: items, conversationsStatus: "ready", conversationsError: null });
  } catch {
    // A failed background refresh leaves the current list in place.
  }
}

async function finalizeCompleted(turn: StreamingTurn): Promise<void> {
  const conversationId = turn.conversationId;
  if (!conversationId) {
    useChatStore.setState({ streaming: null });
    return;
  }
  try {
    const detail = await api.conversations.get(conversationId);
    useChatStore.setState((state) => {
      const stillHere = state.activeConversationId === conversationId || state.activeConversationId === null;
      return {
        ...(stillHere
          ? { detail, detailStatus: "ready" as const, detailError: null, activeConversationId: conversationId }
          : {}),
        streaming: state.streaming?.clientMessageId === turn.clientMessageId ? null : state.streaming,
      };
    });
  } catch {
    // Server refresh failed: keep the finished answer visible using the streamed snapshot.
    const { user, assistant } = optimisticMessages(turn, "complete");
    useChatStore.setState((state) => {
      const base = state.detail && state.detail.id === conversationId ? state.detail : null;
      const messages = [...(base?.messages ?? [])];
      if (user) messages.push(user);
      messages.push(assistant);
      const nowIso = new Date().toISOString();
      const merged: ConversationDetail = base
        ? { ...base, messages, messageCount: messages.length, updatedAt: nowIso }
        : {
            id: conversationId,
            title: titleFromQuestion(turn.question),
            courseId: turn.courseId,
            retrievalMode: turn.mode,
            messageCount: messages.length,
            preview: truncate(turn.question, 160),
            createdAt: new Date(turn.startedAt).toISOString(),
            updatedAt: nowIso,
            lastMessageAt: nowIso,
            messages,
          };
      const stillHere = state.activeConversationId === conversationId || state.activeConversationId === null;
      return {
        ...(stillHere ? { detail: merged, detailStatus: "ready" as const, activeConversationId: conversationId } : {}),
        streaming: state.streaming?.clientMessageId === turn.clientMessageId ? null : state.streaming,
      };
    });
  }
  void refreshConversationList();
}

async function finalizeAborted(turn: StreamingTurn): Promise<void> {
  const conversationId = turn.conversationId;
  if (!conversationId) {
    useChatStore.setState({ streaming: null });
    return;
  }
  // Give the backend a moment to persist the partial answer as "cancelled".
  await delay(450);
  try {
    const detail = await api.conversations.get(conversationId);
    useChatStore.setState((state) => {
      const stillHere = state.activeConversationId === conversationId;
      return {
        ...(stillHere ? { detail, detailStatus: "ready" as const, detailError: null } : {}),
        streaming: state.streaming?.clientMessageId === turn.clientMessageId ? null : state.streaming,
      };
    });
  } catch {
    const partial: StreamingTurn = { ...turn, sources: turn.sources };
    const { user, assistant } = optimisticMessages(partial, "cancelled");
    useChatStore.setState((state) => {
      const base = state.detail && state.detail.id === conversationId ? state.detail : null;
      const messages = [...(base?.messages ?? [])];
      if (user) messages.push(user);
      messages.push(assistant);
      const stillHere = state.activeConversationId === conversationId;
      return {
        ...(stillHere && base ? { detail: { ...base, messages, messageCount: messages.length } } : {}),
        streaming: state.streaming?.clientMessageId === turn.clientMessageId ? null : state.streaming,
      };
    });
  }
  void refreshConversationList();
}

async function executeTurn(request: ChatRequest, turn: StreamingTurn): Promise<void> {
  const turnId = turn.clientMessageId;
  const controller = new AbortController();
  activeController = controller;
  useChatStore.setState({
    streaming: {
      ...turn,
      phase: "connecting",
      answer: "",
      trail: [],
      sources: [],
      error: null,
      finishReason: null,
      done: false,
      startedAt: Date.now(),
    },
    ...(turn.conversationId ? { activeConversationId: turn.conversationId } : {}),
  });

  let completed = false;
  let serverError = false;

  try {
    await streamChat(request, {
      signal: controller.signal,
      onEvent: (message) => {
        const { event, data } = message;
        switch (event) {
          case "conversation": {
            patchTurn(turnId, {
              conversationId: data.conversationId,
              userMessageId: data.userMessageId,
              assistantMessageId: data.assistantMessageId,
            });
            const state = useChatStore.getState();
            if (data.isNew) {
              const nowIso = new Date().toISOString();
              const summary: ConversationSummary = {
                id: data.conversationId,
                title: data.title,
                courseId: turn.courseId,
                retrievalMode: turn.mode,
                messageCount: 2,
                preview: truncate(turn.question, 160),
                createdAt: nowIso,
                updatedAt: nowIso,
                lastMessageAt: nowIso,
              };
              useChatStore.setState({
                conversations: state.conversations.some((item) => item.id === summary.id)
                  ? state.conversations.map((item) => (item.id === summary.id ? summary : item))
                  : [summary, ...state.conversations],
                conversationsStatus: state.conversationsStatus === "idle" ? "ready" : state.conversationsStatus,
              });
            }
            if (!state.activeConversationId) {
              useChatStore.setState({
                activeConversationId: data.conversationId,
                detail: state.detail?.id === data.conversationId ? state.detail : null,
                detailStatus: "ready",
                detailError: null,
              });
            }
            break;
          }
          case "retrieval_started": {
            patchTurn(turnId, { phase: "thinking" });
            upsertTrail(turnId, {
              id: "rag",
              kind: "retrieval",
              status: "running",
              label: "Searching course materials…",
            });
            break;
          }
          case "retrieval_completed": {
            if (data.ok && data.passages > 0) {
              upsertTrail(turnId, {
                id: "rag",
                kind: "retrieval",
                status: "ok",
                label: `Found ${pluralize(data.passages, "passage")} in course materials`,
                count: data.passages,
              });
            } else if (data.ok) {
              upsertTrail(turnId, {
                id: "rag",
                kind: "retrieval",
                status: "empty",
                label: "No matching passages in course materials",
                detail: data.insufficient
                  ? (data.message ?? "No sufficiently relevant passages were found.")
                  : data.message,
                count: 0,
              });
            } else {
              upsertTrail(turnId, {
                id: "rag",
                kind: "retrieval",
                status: "failed",
                label: "Course materials unavailable",
                detail: data.message ?? "Course-material search is temporarily unavailable.",
              });
            }
            break;
          }
          case "web_search_started": {
            patchTurn(turnId, { phase: "thinking" });
            upsertTrail(turnId, {
              id: "web",
              kind: "web",
              status: "running",
              label: "Searching the web…",
              detail: data.query ? `“${data.query}”` : undefined,
            });
            break;
          }
          case "web_search_completed": {
            if (data.ok && data.results > 0) {
              upsertTrail(turnId, {
                id: "web",
                kind: "web",
                status: "ok",
                label: `Found ${pluralize(data.results, "web result")}`,
                count: data.results,
              });
            } else if (data.ok) {
              upsertTrail(turnId, {
                id: "web",
                kind: "web",
                status: "empty",
                label: "No web results matched",
                detail: data.message,
                count: 0,
              });
            } else {
              upsertTrail(turnId, {
                id: "web",
                kind: "web",
                status: "failed",
                label: "Web search unavailable",
                detail: data.message ?? "Web search is temporarily unavailable.",
              });
            }
            break;
          }
          case "answer_started": {
            patchTurn(turnId, { phase: "answering" });
            break;
          }
          case "answer_chunk": {
            useChatStore.setState((state) => {
              const current = state.streaming;
              if (!current || current.clientMessageId !== turnId) return {};
              return {
                streaming: { ...current, phase: "answering", answer: current.answer + data.delta },
              };
            });
            break;
          }
          case "sources": {
            patchTurn(turnId, { sources: data.sources });
            break;
          }
          case "answer_completed": {
            completed = true;
            patchTurn(turnId, {
              sources: data.sources,
              finishReason: data.finishReason,
              conversationId: data.conversationId,
              assistantMessageId: data.messageId,
            });
            break;
          }
          case "error": {
            serverError = true;
            patchTurn(turnId, {
              error: { code: data.code, message: data.message, retryable: data.retryable },
              done: true,
            });
            break;
          }
          default:
            break;
        }
      },
    });

    const latest = useChatStore.getState().streaming;
    if (!latest || latest.clientMessageId !== turnId) return;

    if (completed) {
      await finalizeCompleted(latest);
    } else if (serverError) {
      // Error bubble stays visible (with Retry) until the user retries, dismisses, or sends a new message.
      void refreshConversationList();
    } else {
      patchTurn(turnId, {
        error: {
          code: "STREAM_INTERRUPTED",
          message: "The connection ended before the answer finished. Check your network and try again.",
          retryable: true,
        },
        done: true,
      });
    }
  } catch (error) {
    const latest = useChatStore.getState().streaming;
    if (!latest || latest.clientMessageId !== turnId) return;
    if (isAbortError(error) || controller.signal.aborted) {
      await finalizeAborted(latest);
      return;
    }
    const apiError = error instanceof ApiError ? error : null;
    patchTurn(turnId, {
      error: {
        code: apiError?.code ?? "NETWORK_ERROR",
        message: errorMessage(error),
        retryable: apiError?.retryable ?? true,
      },
      done: true,
    });
  } finally {
    if (activeController === controller) activeController = null;
  }
}

/* --------------------------------- Store --------------------------------- */

const INITIAL_STATE = {
  conversations: [] as ConversationSummary[],
  conversationsStatus: "idle" as ConversationsStatus,
  conversationsError: null as string | null,
  activeConversationId: null as string | null,
  detail: null as ConversationDetail | null,
  detailStatus: "idle" as DetailStatus,
  detailError: null as string | null,
  streaming: null as StreamingTurn | null,
};

export const useChatStore = create<ChatState>((set, get) => ({
  ...INITIAL_STATE,

  loadConversations: async () => {
    if (get().conversationsStatus === "loading") return;
    const hasList = get().conversations.length > 0;
    set({ conversationsStatus: hasList ? "ready" : "loading", conversationsError: null });
    try {
      const { items } = await api.conversations.list();
      set({ conversations: items, conversationsStatus: "ready", conversationsError: null });
    } catch (error) {
      set({
        conversationsStatus: get().conversations.length > 0 ? "ready" : "error",
        conversationsError: errorMessage(error),
      });
    }
  },

  loadConversation: async (id) => {
    const state = get();
    const turn = state.streaming;

    // The stream owns this conversation right now: don't fetch half-written server state.
    if (turn && turn.conversationId === id && !turn.done) {
      if (state.activeConversationId !== id) {
        set({
          activeConversationId: id,
          detail: state.detail?.id === id ? state.detail : null,
          detailStatus: "ready",
          detailError: null,
        });
      }
      return;
    }
    if (turn && turn.conversationId === id && turn.done) {
      set({ streaming: null });
    }

    set((current) => ({
      activeConversationId: id,
      detail: current.detail?.id === id && current.detail ? current.detail : null,
      detailStatus: "loading",
      detailError: null,
    }));
    try {
      const detail = await api.conversations.get(id);
      if (get().activeConversationId !== id) return;
      set({ detail, detailStatus: "ready", detailError: null });
    } catch (error) {
      if (get().activeConversationId !== id) return;
      set({ detail: null, detailStatus: "error", detailError: errorMessage(error) });
    }
  },

  startNewConversation: () => {
    const turn = get().streaming;
    if (turn && !turn.done) activeController?.abort();
    set({ activeConversationId: null, detail: null, detailStatus: "idle", detailError: null, streaming: null });
  },

  sendMessage: async ({ message, courseId, mode }) => {
    const state = get();
    if (state.streaming && !state.streaming.done) return;
    const question = message.trim();
    if (!question) return;
    const conversationId = state.activeConversationId ?? undefined;
    const clientMessageId = newClientMessageId();
    const request: ChatRequest = {
      ...(conversationId ? { conversationId } : {}),
      message: question,
      clientMessageId,
      courseId,
      retrievalMode: mode,
    };
    await executeTurn(request, {
      conversationId: conversationId ?? null,
      userMessageId: null,
      assistantMessageId: null,
      clientMessageId,
      question,
      regenerate: false,
      mode,
      courseId,
      phase: "connecting",
      answer: "",
      trail: [],
      sources: [],
      error: null,
      finishReason: null,
      done: false,
      startedAt: Date.now(),
    });
  },

  regenerate: async (options) => {
    const state = get();
    if (state.streaming && !state.streaming.done) return;
    const conversationId = state.activeConversationId;
    const detail = state.detail && state.detail.id === conversationId ? state.detail : null;
    if (!conversationId || !detail) return;
    let lastUserIndex = -1;
    for (let index = detail.messages.length - 1; index >= 0; index -= 1) {
      if (detail.messages[index].role === "user") {
        lastUserIndex = index;
        break;
      }
    }
    if (lastUserIndex < 0) return;
    const question = detail.messages[lastUserIndex].content;
    const mode = options?.mode ?? detail.retrievalMode;
    const courseId = options && "courseId" in options ? (options.courseId ?? null) : detail.courseId;
    const clientMessageId = newClientMessageId();
    const request: ChatRequest = { conversationId, regenerate: true, courseId, retrievalMode: mode };
    await executeTurn(request, {
      conversationId,
      userMessageId: detail.messages[lastUserIndex].id,
      assistantMessageId: null,
      clientMessageId,
      question,
      regenerate: true,
      mode,
      courseId,
      phase: "connecting",
      answer: "",
      trail: [],
      sources: [],
      error: null,
      finishReason: null,
      done: false,
      startedAt: Date.now(),
    });
  },

  retryFailedTurn: async () => {
    const state = get();
    const turn = state.streaming;
    if (!turn || !turn.done) return;
    if (turn.regenerate) {
      if (!turn.conversationId) return;
      const clientMessageId = newClientMessageId();
      await executeTurn(
        { conversationId: turn.conversationId, regenerate: true, courseId: turn.courseId, retrievalMode: turn.mode },
        { ...turn, clientMessageId, error: null, finishReason: null, done: false },
      );
      return;
    }
    // Reuse the same clientMessageId so the backend can de-duplicate the user message.
    const request: ChatRequest = {
      ...(turn.conversationId ? { conversationId: turn.conversationId } : {}),
      message: turn.question,
      clientMessageId: turn.clientMessageId,
      courseId: turn.courseId,
      retrievalMode: turn.mode,
    };
    await executeTurn(request, { ...turn, error: null, finishReason: null, done: false });
  },

  dismissFailedTurn: () => {
    const state = get();
    const turn = state.streaming;
    if (!turn || !turn.done) return;
    const conversationId = turn.conversationId;
    set({ streaming: null });
    if (conversationId && state.activeConversationId === conversationId) {
      void get().loadConversation(conversationId);
    } else {
      void refreshConversationList();
    }
  },

  stop: () => {
    const turn = get().streaming;
    if (!turn || turn.done) return;
    activeController?.abort();
  },

  deleteConversation: async (id) => {
    const state = get();
    if (state.streaming && state.streaming.conversationId === id) {
      activeController?.abort();
      set({ streaming: null });
    }
    try {
      await api.conversations.remove(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        // Already gone on the server; treat as deleted.
      } else {
        throw new Error(errorMessage(error));
      }
    }
    set((current) => ({
      conversations: current.conversations.filter((item) => item.id !== id),
      ...(current.activeConversationId === id
        ? { activeConversationId: null, detail: null, detailStatus: "idle" as const, detailError: null }
        : {}),
    }));
  },

  renameConversation: async (id, title) => {
    const clean = title.trim();
    if (!clean) throw new Error("Enter a title first.");
    let updated: ConversationDetail;
    try {
      updated = await api.conversations.rename(id, { title: clean });
    } catch (error) {
      throw new Error(errorMessage(error));
    }
    set((state) => ({
      conversations: state.conversations.map((item) =>
        item.id === id ? { ...item, title: updated.title, updatedAt: updated.updatedAt } : item,
      ),
      ...(state.detail?.id === id ? { detail: { ...state.detail, title: updated.title } } : {}),
    }));
  },

  reset: () => {
    activeController?.abort();
    activeController = null;
    set({ ...INITIAL_STATE });
  },
}));
