import { Loader2, X } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Dialog } from "./Dialog";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Confirmation modal for destructive actions. Initial focus lands on Cancel, the safe choice. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busyLabel,
  cancelLabel = "Cancel",
  tone = "danger",
  busy = false,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  return (
    <Dialog open={open} onClose={busy ? () => undefined : onCancel} labelledBy={titleId}>
      <div className="sheet-head">
        <h2 id={titleId} className="font-display text-xl font-semibold text-ink">
          {title}
        </h2>
        <button type="button" className="icon-btn -mr-2 -mt-1" onClick={onCancel} disabled={busy} aria-label="Close dialog">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="sheet-body pt-1 text-sm leading-relaxed text-ink-soft">{description}</div>
      {error ? (
        <p role="alert" className="mx-6 mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="sheet-foot">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy} autoFocus>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={tone === "danger" ? "btn btn-danger" : "btn btn-primary"}
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
          {busy ? (busyLabel ?? "Working…") : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
