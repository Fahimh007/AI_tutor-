import { useEffect, type KeyboardEvent, type RefObject } from "react";
import { ArrowUp, Square } from "lucide-react";
import { formatNumber } from "../../lib/format";

const MAX_LENGTH = 8000;
const MAX_TEXTAREA_HEIGHT = 176;

interface ChatComposerProps {
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** True while any answer is streaming (here or in another conversation): the send button becomes Stop. */
  streaming: boolean;
  disabled: boolean;
  disabledHint?: string | null;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

export function ChatComposer({
  draft,
  onDraftChange,
  onSend,
  onStop,
  streaming,
  disabled,
  disabledHint,
  textareaRef,
}: ChatComposerProps) {
  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [draft, textareaRef]);

  const canSend = !disabled && !streaming && draft.trim().length > 0;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend) onSend();
    }
  };

  return (
    <div className="border-t border-line bg-paper px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:px-6">
      <form
        className="mx-auto w-full max-w-3xl"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSend();
        }}
      >
        {disabledHint ? <p className="mb-2 text-xs leading-relaxed text-muted sm:text-center">{disabledHint}</p> : null}
        <div className="composer-shell flex items-end gap-2 rounded-2xl border border-line-strong bg-surface p-2 shadow-card">
          <label htmlFor="chat-composer" className="sr-only">
            Ask the tutor a question
          </label>
          <textarea
            id="chat-composer"
            name="message"
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask a question about your course materials…"
            maxLength={MAX_LENGTH}
            disabled={disabled || streaming}
            autoComplete="off"
            spellCheck
            aria-describedby="composer-instructions"
            className="composer-textarea scroll-slim max-h-44 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[0.95rem] leading-relaxed text-ink placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60"
          />
          {streaming ? (
            <button type="button" className="btn btn-secondary shrink-0 px-3.5" onClick={onStop} aria-label="Stop generating">
              <Square size={13} fill="currentColor" aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button type="submit" className="btn btn-primary shrink-0 px-3.5" disabled={!canSend} aria-label="Send message">
              <ArrowUp size={17} aria-hidden="true" />
              <span>Send</span>
            </button>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-xs leading-relaxed text-muted">
          <p id="composer-instructions" className="hidden sm:block">
            Press <kbd className="kbd">Enter</kbd> to send, <kbd className="kbd">Shift</kbd>&nbsp;+&nbsp;
            <kbd className="kbd">Enter</kbd> for a new line.
          </p>
          {draft.length > MAX_LENGTH - 1000 ? (
            <p className="tabular-nums" aria-live="polite">
              {formatNumber(draft.length)} / {formatNumber(MAX_LENGTH)} characters
            </p>
          ) : (
            <p className="sm:text-right">Answers can be wrong — check the cited sources.</p>
          )}
        </div>
      </form>
    </div>
  );
}
