import { useMemo } from "react";
import { Info, Loader2, RefreshCw, RotateCcw, TriangleAlert } from "lucide-react";
import type { Message } from "@ai-tutor/shared";
import type { StreamingTurn } from "../../stores/chat-store";
import { stripCitationMarkers } from "../../lib/citations";
import { BrandSealDecorative } from "../ui/Brand";
import { CitationSources } from "./CitationSources";
import { CopyButton } from "./CopyButton";
import { MarkdownContent } from "./MarkdownContent";
import { ResearchTrail, trailFromMessage } from "./ResearchTrail";

function AssistantAvatar() {
  return (
    <span className="mt-0.5 hidden h-8 w-8 shrink-0 items-center justify-center sm:flex" aria-hidden="true">
      <BrandSealDecorative size={28} className="text-teal" />
    </span>
  );
}

/** Coarse, user-facing status line for the in-progress turn (never hidden chain-of-thought). */
export function liveStatusLabel(turn: StreamingTurn): string {
  if (turn.done) return "";
  if (turn.phase === "connecting") return "Connecting to the tutor…";
  const running = [...turn.trail].reverse().find((step) => step.status === "running");
  if (running) return running.kind === "web" ? "Searching the web…" : "Reading your course materials…";
  if (turn.phase === "answering") return turn.answer ? "Writing the answer…" : "Thinking about your question…";
  return "Thinking…";
}

function readErrorMessage(metadata: Message["metadata"]): string | null {
  const candidate = (metadata as Record<string, unknown>).error;
  if (candidate && typeof candidate === "object" && "message" in candidate) {
    const message = (candidate as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return null;
}

/* ------------------------------ User message ------------------------------ */

export function UserMessageItem({ message }: { message: Message }) {
  return (
    <div className="animate-rise flex justify-end">
      <div className="max-w-[92%] rounded-2xl rounded-br-md border border-teal/15 bg-teal-soft px-4 py-2.5 text-[0.95rem] leading-relaxed text-ink sm:max-w-[82%]">
        <span className="sr-only">You asked: </span>
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
      </div>
    </div>
  );
}

/* --------------------------- Persisted assistant --------------------------- */

interface AssistantMessageItemProps {
  message: Message;
  canRegenerate: boolean;
  onRegenerate: () => void;
  busy: boolean;
}

export function AssistantMessageItem({ message, canRegenerate, onRegenerate, busy }: AssistantMessageItemProps) {
  const steps = useMemo(() => trailFromMessage(message), [message]);
  const content = message.content.trim();
  const hasContent = content.length > 0;
  const isError = message.status === "error";
  const isCancelled = message.status === "cancelled";
  const errorText = isError ? (readErrorMessage(message.metadata) ?? "The AI model request failed. Please try again.") : null;
  const showFailedNotice = !hasContent && isError;
  const showStoppedNote = !hasContent && isCancelled;

  return (
    <article className="animate-rise flex gap-3" aria-label="Tutor response">
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        <ResearchTrail steps={steps} />

        {hasContent ? <MarkdownContent content={message.content} sources={message.sources} /> : null}

        {showStoppedNote ? (
          <p className="text-sm italic leading-relaxed text-muted">
            Generation was stopped before an answer was written.
          </p>
        ) : null}

        {showFailedNotice ? (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger-soft/50 p-3.5">
            <TriangleAlert size={17} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">The tutor couldn’t finish that answer</p>
              <p className="mt-0.5 break-words text-sm leading-relaxed text-ink-soft">{errorText}</p>
            </div>
          </div>
        ) : null}

        {hasContent && (isError || isCancelled) ? (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Info size={13} className="mt-0.5" aria-hidden="true" />
            {isError
              ? "This answer was interrupted before it finished, so parts of it may be incomplete."
              : "Generation was stopped before this answer finished."}
          </p>
        ) : null}

        {message.sources.length > 0 ? <CitationSources sources={message.sources} /> : null}

        {hasContent || canRegenerate ? (
          <div className="mt-3 flex flex-wrap items-center gap-1">
            {hasContent ? <CopyButton text={message.content} ariaLabel="Copy answer" /> : null}
            {canRegenerate ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onRegenerate} disabled={busy}>
                <RefreshCw size={14} aria-hidden="true" />
                Regenerate answer
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

/* ----------------------- In-progress or failed turn ------------------------ */

interface StreamingBubbleProps {
  turn: StreamingTurn;
  onRetry: () => void;
  onDismiss: () => void;
}

export function StreamingBubble({ turn, onRetry, onDismiss }: StreamingBubbleProps) {
  const failed = Boolean(turn.error);
  const statusLabel = liveStatusLabel(turn);
  const showCaret = !turn.done && !failed;

  // If the stream failed before sources arrived, hide raw [S1]/[W1] markers instead of showing them as text.
  const displayAnswer =
    failed && turn.sources.length === 0 ? stripCitationMarkers(turn.answer) : turn.answer;

  return (
    <article className="animate-rise flex gap-3" aria-label="Tutor response" aria-busy={!turn.done}>
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        <ResearchTrail steps={turn.trail} />

        {displayAnswer ? <MarkdownContent content={displayAnswer} sources={turn.sources} streaming={showCaret} /> : null}

        {!displayAnswer && !failed ? (
          <div>
            <p className="flex items-center gap-2 text-sm text-muted">
              <Loader2 size={15} className="animate-spin text-teal motion-reduce:animate-none" aria-hidden="true" />
              <span>{statusLabel}</span>
            </p>
            <div className="mt-3.5 space-y-2.5" aria-hidden="true">
              <div className="skeleton h-3.5 w-[92%]" />
              <div className="skeleton h-3.5 w-[78%]" />
              <div className="skeleton h-3.5 w-[56%]" />
            </div>
          </div>
        ) : null}

        {turn.sources.length > 0 ? <CitationSources sources={turn.sources} /> : null}

        {failed && turn.error ? (
          <div role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-soft/50 p-3.5">
            <div className="flex items-start gap-2.5">
              <TriangleAlert size={17} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {displayAnswer ? "The answer was interrupted" : "The tutor couldn’t finish that answer"}
                </p>
                <p className="mt-1 break-words text-sm leading-relaxed text-ink-soft">{turn.error.message}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                    <RotateCcw size={14} aria-hidden="true" />
                    Try again
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </article>
  );
}

/* ------------------------------ Loading state ------------------------------ */

export function ConversationSkeleton() {
  return (
    <div className="space-y-8" aria-hidden="true">
      <div className="flex justify-end">
        <div className="skeleton h-11 w-[58%] rounded-2xl" />
      </div>
      <div className="flex gap-3">
        <div className="skeleton hidden h-8 w-8 rounded-full sm:block" />
        <div className="flex-1 space-y-2.5">
          <div className="skeleton h-5 w-44 rounded-full" />
          <div className="skeleton h-3.5 w-full" />
          <div className="skeleton h-3.5 w-[88%]" />
          <div className="skeleton h-3.5 w-[64%]" />
        </div>
      </div>
    </div>
  );
}
