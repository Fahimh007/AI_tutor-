import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowDown, MessageSquarePlus, TriangleAlert } from "lucide-react";
import type { Message, RetrievalMode } from "@ai-tutor/shared";
import { useAuthStore } from "../stores/auth-store";
import { useChatStore } from "../stores/chat-store";
import { useCourseStore } from "../stores/course-store";
import { formatDate } from "../lib/format";
import { ChatComposer } from "../components/chat/ChatComposer";
import { ChatEmptyState } from "../components/chat/ChatEmptyState";
import {
  AssistantMessageItem,
  ConversationSkeleton,
  StreamingBubble,
  UserMessageItem,
} from "../components/chat/ChatMessages";
import { ChatToolbar } from "../components/chat/ChatToolbar";

const MODES: RetrievalMode[] = ["rag", "web", "hybrid"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseMode(value: string | null): RetrievalMode | null {
  return value && (MODES as string[]).includes(value) ? (value as RetrievalMode) : null;
}

function isNearBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 140;
}

/** Drops trailing assistant messages after the last user turn (used while regenerating). */
function dropTrailingAssistants(messages: Message[]): Message[] {
  let end = messages.length;
  while (end > 0 && messages[end - 1].role === "assistant") end -= 1;
  return messages.slice(0, end);
}

export function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const user = useAuthStore((state) => state.user);
  const config = useAuthStore((state) => state.config);
  const courses = useCourseStore((state) => state.courses);

  const activeConversationId = useChatStore((state) => state.activeConversationId);
  const detail = useChatStore((state) => state.detail);
  const detailStatus = useChatStore((state) => state.detailStatus);
  const detailError = useChatStore((state) => state.detailError);
  const streaming = useChatStore((state) => state.streaming);
  const loadConversation = useChatStore((state) => state.loadConversation);
  const startNewConversation = useChatStore((state) => state.startNewConversation);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const regenerate = useChatStore((state) => state.regenerate);
  const retryFailedTurn = useChatStore((state) => state.retryFailedTurn);
  const dismissFailedTurn = useChatStore((state) => state.dismissFailedTurn);
  const stop = useChatStore((state) => state.stop);

  const [draft, setDraft] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [showJump, setShowJump] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const wasStreamingRef = useRef(false);

  const streamingActive = Boolean(streaming && !streaming.done);

  /* ------------------------------ Route state ------------------------------ */

  useEffect(() => {
    stickRef.current = true;
    setShowJump(false);
    setAnnouncement("");
    if (conversationId) {
      void loadConversation(conversationId);
    } else {
      startNewConversation();
    }
  }, [conversationId, loadConversation, startNewConversation]);

  // When the first message creates a conversation, reflect its id in the URL without adding history entries.
  useEffect(() => {
    if (!conversationId && activeConversationId && streaming) {
      navigate(`/c/${activeConversationId}`, { replace: true });
    }
  }, [conversationId, activeConversationId, streaming, navigate]);

  // Loaded conversations should clear the composer of anything left from the previous view.
  useEffect(() => {
    setDraft("");
  }, [conversationId]);

  /* ------------------------------ URL controls ----------------------------- */

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value === null || value === "") next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const detailForThisRoute = detail && detail.id === (activeConversationId ?? conversationId) ? detail : null;
  const mode = parseMode(searchParams.get("mode")) ?? detailForThisRoute?.retrievalMode ?? "hybrid";

  const courseParam = searchParams.get("course");
  const explicitCourse: string | null | undefined =
    courseParam === null ? undefined : courseParam === "all" || !UUID_RE.test(courseParam) ? null : courseParam;
  const courseId = explicitCourse !== undefined ? explicitCourse : (detailForThisRoute?.courseId ?? null);

  const courseOptions = useMemo(() => {
    if (!courseId || courses.some((course) => course.id === courseId)) return courses;
    return [...courses, { id: courseId, title: "Course from this conversation" }];
  }, [courses, courseId]);

  const handleModeChange = (nextMode: RetrievalMode) => updateParams({ mode: nextMode });
  const handleCourseChange = (nextCourseId: string | null) => updateParams({ course: nextCourseId ?? "all" });

  /* ------------------------------ Document title --------------------------- */

  const title = conversationId ? (detailForThisRoute?.title ?? "Conversation") : "New conversation";
  useEffect(() => {
    document.title = conversationId ? `${title} · The Study` : "The Study — AI Tutor";
  }, [conversationId, title]);

  /* -------------------------------- Messages ------------------------------- */

  const showStream = Boolean(
    streaming &&
      (streaming.conversationId
        ? streaming.conversationId === activeConversationId
        : activeConversationId === null && !streaming.regenerate),
  );

  const persistedMessages = detailForThisRoute?.messages ?? [];

  const visibleMessages = useMemo(() => {
    if (!showStream || !streaming) return persistedMessages;
    const base = streaming.regenerate ? dropTrailingAssistants(persistedMessages) : persistedMessages;
    if (streaming.regenerate || !streaming.question) return base;
    const alreadyPersisted = base.some(
      (message) => message.clientMessageId === streaming.clientMessageId && message.role === "user",
    );
    if (alreadyPersisted) return base;
    const optimisticUser: Message = {
      id: `optimistic-user-${streaming.clientMessageId}`,
      conversationId: streaming.conversationId ?? "",
      role: "user",
      content: streaming.question,
      status: "complete",
      clientMessageId: streaming.clientMessageId,
      retrievalMode: streaming.mode,
      courseId: streaming.courseId,
      sources: [],
      metadata: {},
      createdAt: new Date(streaming.startedAt).toISOString(),
    };
    return [...base, optimisticUser];
  }, [persistedMessages, showStream, streaming]);

  /* ------------------------------ Scroll & live ---------------------------- */

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior });
  }, []);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const near = isNearBottom(element);
    stickRef.current = near;
    setShowJump(!near && Boolean(useChatStore.getState().streaming && !useChatStore.getState().streaming?.done));
  };

  const messageCount = persistedMessages.length;
  const streamAnswerLength = streaming?.answer.length ?? 0;
  const streamPhase = streaming?.phase ?? null;
  const streamDone = streaming?.done ?? null;
  const streamError = streaming?.error?.message ?? null;

  useEffect(() => {
    if (!stickRef.current) return;
    scrollToBottom();
  }, [messageCount, streamAnswerLength, streamPhase, streamDone, streamError, showStream, conversationId, scrollToBottom]);

  useEffect(() => {
    if (detailForThisRoute && detailStatus === "ready") {
      stickRef.current = true;
      scrollToBottom();
    }
  }, [detailForThisRoute, detailStatus, conversationId, scrollToBottom]);

  useEffect(() => {
    if (!streamingActive) {
      setShowJump(false);
      return;
    }
    const element = scrollRef.current;
    if (element && !isNearBottom(element)) setShowJump(true);
  }, [streamingActive, streamAnswerLength]);

  useEffect(() => {
    const active = Boolean(streaming && !streaming.done);
    if (wasStreamingRef.current && !active) {
      if (streaming?.error) setAnnouncement("The tutor ran into a problem. Review the message for details.");
      else if (streaming?.finishReason === "stop") setAnnouncement("Answer complete. Sources are listed below the answer.");
    }
    wasStreamingRef.current = active;
  }, [streaming]);

  /* -------------------------------- Actions -------------------------------- */

  const handleSend = () => {
    const question = draft.trim();
    if (!question || streamingActive) return;
    setDraft("");
    stickRef.current = true;
    void sendMessage({ message: question, courseId, mode });
  };

  const handlePickSuggestion = (prompt: string) => {
    setDraft(prompt);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleDismissFailed = () => {
    if (streaming && !streaming.conversationId && !streaming.regenerate) {
      const question = streaming.question;
      setDraft((current) => (current.trim() ? current : question));
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    }
    dismissFailedTurn();
  };

  /* -------------------------------- Rendering ------------------------------ */

  const llmReady = config?.llmConfigured !== false;
  const detailBlocking = Boolean(conversationId) && detailStatus !== "ready" && !detailForThisRoute;
  const composerDisabled = streamingActive || !llmReady || detailBlocking;
  let disabledHint: string | null = null;
  if (!llmReady) {
    disabledHint =
      "The AI model isn’t configured on this server yet. An administrator needs to set LLM_PROVIDER, LLM_MODEL and LLM_API_KEY.";
  } else if (!streamingActive && mode !== "rag" && config?.searchConfigured === false) {
    disabledHint =
      mode === "web"
        ? "Web search is off on this server. Switch to Hybrid or Materials to answer from course materials."
        : "Web search is off on this server, so this answer will rely on course materials alone.";
  } else if (detailBlocking && detailStatus === "error") {
    disabledHint = "This conversation couldn’t be loaded. Retry above, or start a new conversation.";
  } else if (!user) {
    disabledHint = "Sign in to ask the tutor a question.";
  }

  const showEmpty =
    !showStream && visibleMessages.length === 0 && (conversationId ? detailForThisRoute !== null : true);
  const showSkeleton = Boolean(conversationId) && !showStream && !detailForThisRoute && detailStatus === "loading";
  const showLoadError = Boolean(conversationId) && !showStream && !detailForThisRoute && detailStatus === "error";
  const showSearching = streaming?.phase === "connecting" && !streaming.conversationId && !streaming.error;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ChatToolbar
        title={title}
        titlePending={Boolean(conversationId) && !detailForThisRoute && detailStatus === "loading"}
        mode={mode}
        onModeChange={handleModeChange}
        courses={courseOptions}
        courseId={courseId}
        onCourseChange={handleCourseChange}
      />

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scroll-slim relative min-h-0 flex-1 overflow-y-auto"
        tabIndex={-1}
      >
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {announcement}
          </div>

          {showSkeleton ? <ConversationSkeleton /> : null}

          {showLoadError ? (
            <div className="card mx-auto max-w-lg p-6 text-center">
              <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
                <TriangleAlert size={20} aria-hidden="true" />
              </span>
              <h2 className="mt-3 font-display text-xl font-semibold text-ink">We couldn’t open this conversation</h2>
              <p role="alert" className="mt-2 text-sm leading-relaxed text-ink-soft">
                {detailError ?? "The conversation may have been deleted, or it belongs to another account."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {conversationId ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void loadConversation(conversationId)}
                  >
                    Try again
                  </button>
                ) : null}
                <Link to="/" className="btn btn-primary">
                  <MessageSquarePlus size={16} aria-hidden="true" />
                  Start a new conversation
                </Link>
              </div>
            </div>
          ) : null}

          {showEmpty ? (
            <ChatEmptyState
              onPick={handlePickSuggestion}
              disabled={composerDisabled}
              webConfigured={config ? config.searchConfigured : null}
            />
          ) : null}

          {!showSkeleton && !showLoadError && visibleMessages.length > 0 ? (
            <div className="space-y-7">
              {visibleMessages.map((message, index) => {
                if (message.role === "user") {
                  return <UserMessageItem key={message.id} message={message} />;
                }
                const isLast = index === visibleMessages.length - 1;
                return (
                  <AssistantMessageItem
                    key={message.id}
                    message={message}
                    canRegenerate={isLast && !showStream && !streamingActive}
                    busy={streamingActive}
                    onRegenerate={() => {
                      stickRef.current = true;
                      void regenerate({ mode, courseId });
                    }}
                  />
                );
              })}
            </div>
          ) : null}

          {showStream && streaming ? (
            <div className={visibleMessages.length > 0 ? "mt-7" : ""}>
              <StreamingBubble
                turn={streaming}
                onRetry={() => {
                  stickRef.current = true;
                  void retryFailedTurn();
                }}
                onDismiss={handleDismissFailed}
              />
            </div>
          ) : null}

          {showSearching ? (
            <p className="mt-3 text-xs leading-relaxed text-muted" role="status">
              Opening a new conversation…
            </p>
          ) : null}

          {detailForThisRoute && detailForThisRoute.messages.length > 0 && !streaming ? (
            <p className="mt-10 text-center text-xs text-muted">
              Started {formatDate(detailForThisRoute.createdAt)} · Last updated {formatDate(detailForThisRoute.updatedAt)}
            </p>
          ) : null}
        </div>
      </div>

      {showJump ? (
        <div className="relative">
          <button
            type="button"
            className="btn btn-secondary btn-sm absolute -top-12 left-1/2 z-10 -translate-x-1/2 shadow-pop"
            onClick={() => {
              stickRef.current = true;
              setShowJump(false);
              scrollToBottom("smooth");
            }}
          >
            <ArrowDown size={14} aria-hidden="true" />
            Jump to latest
          </button>
        </div>
      ) : null}

      <ChatComposer
        draft={draft}
        onDraftChange={setDraft}
        onSend={handleSend}
        onStop={stop}
        streaming={streamingActive}
        disabled={composerDisabled}
        disabledHint={disabledHint}
        textareaRef={textareaRef}
      />
    </div>
  );
}
