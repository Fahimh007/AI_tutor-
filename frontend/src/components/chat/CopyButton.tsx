import { Check, Copy } from "lucide-react";
import { useCopy } from "../../hooks/useCopy";

interface CopyButtonProps {
  text: string;
  /** Accessible name, e.g. "Copy answer" or "Copy code". */
  ariaLabel: string;
  /** Visible button text. Defaults to "Copy"; switches to "Copied" briefly after success. */
  visibleLabel?: string;
  compact?: boolean;
  className?: string;
}

export function CopyButton({ text, ariaLabel, visibleLabel = "Copy", compact = false, className = "" }: CopyButtonProps) {
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => void copy(text)}
      className={compact ? `btn btn-ghost btn-sm h-7 min-h-0 px-2 text-xs ${className}` : `btn btn-ghost btn-sm ${className}`}
      aria-label={copied ? "Copied to clipboard" : ariaLabel}
    >
      {copied ? (
        <Check size={14} className="text-ok" aria-hidden="true" />
      ) : (
        <Copy size={14} aria-hidden="true" />
      )}
      <span>{copied ? "Copied" : visibleLabel}</span>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}
