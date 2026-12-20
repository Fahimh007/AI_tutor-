import { BookOpen, Globe, ShieldCheck } from "lucide-react";

const SUGGESTIONS: Array<{ subject: string; prompt: string }> = [
  { subject: "Physics", prompt: "Explain Newton’s second law with a worked example." },
  { subject: "Biology", prompt: "Compare mitosis and meiosis in a table." },
  { subject: "Study skills", prompt: "Summarize the key ideas from my uploaded notes." },
  { subject: "Earth science", prompt: "What causes the seasons on Earth?" },
];

interface ChatEmptyStateProps {
  onPick: (prompt: string) => void;
  disabled: boolean;
  /** null while unknown. */
  webConfigured: boolean | null;
}

/** First-run state of a new conversation: an editorial introduction and starting points. */
export function ChatEmptyState({ onPick, disabled, webConfigured }: ChatEmptyStateProps) {
  return (
    <div className="animate-rise py-2">
      <p className="eyebrow">The Study · AI Tutor</p>
      <h2 className="mt-3 font-display text-3xl font-semibold leading-[1.12] tracking-[-0.02em] text-ink sm:text-[2.5rem]">
        What are you studying today?
      </h2>
      <p className="mt-3.5 max-w-[54ch] text-[0.975rem] leading-relaxed text-muted">
        Ask a question and get a clear, step-by-step answer grounded in your course materials and the web — with a
        citation for every claim.
      </p>

      <div className="mt-8">
        <h3 className="eyebrow">Try asking</h3>
        <ul className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          {SUGGESTIONS.map((suggestion) => (
            <li key={suggestion.prompt}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(suggestion.prompt)}
                className="group flex h-full w-full flex-col gap-1.5 rounded-2xl border border-line bg-surface p-3.5 text-left shadow-card transition-[border-color,background-color,transform,box-shadow] duration-150 hover:border-teal/50 hover:bg-surface-2 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55"
              >
                <span className="eyebrow text-[0.625rem] transition-colors duration-150 group-hover:text-teal">
                  {suggestion.subject}
                </span>
                <span className="text-sm font-medium leading-snug text-ink">{suggestion.prompt}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-9 grid gap-5 border-t border-line pt-6 sm:grid-cols-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <BookOpen size={16} className="text-teal" aria-hidden="true" />
            Course materials first
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            The tutor checks the course materials you can access before looking anywhere else.
          </p>
        </div>
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Globe size={16} className="text-amber" aria-hidden="true" />
            Real web sources
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            {webConfigured === false
              ? "Web search is switched off on this server, so answers rely on your course materials."
              : "Web results keep their real titles, links and dates — never made-up ones."}
          </p>
        </div>
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ShieldCheck size={16} className="text-teal" aria-hidden="true" />
            Honest citations
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Claims carry{" "}
            <span className="citation-chip citation-chip--static" aria-hidden="true">
              S1
            </span>{" "}
            or{" "}
            <span className="citation-chip citation-chip--static" data-kind="web" aria-hidden="true">
              W1
            </span>{" "}
            markers that link to the source below the answer. When evidence is thin, the tutor says so.
          </p>
        </div>
      </div>
    </div>
  );
}
