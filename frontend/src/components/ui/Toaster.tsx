import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useUiStore } from "../../stores/ui-store";

const TONE_ICON = {
  info: Info,
  success: CheckCircle2,
  error: XCircle,
} as const;

/** Fixed toast stack. Announced politely to assistive tech without stealing focus. */
export function Toaster() {
  const toasts = useUiStore((state) => state.toasts);
  const dismissToast = useUiStore((state) => state.dismissToast);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:items-end sm:px-6"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const Icon = TONE_ICON[toast.tone];
        const toneClass =
          toast.tone === "error"
            ? "border-danger/35 text-ink"
            : toast.tone === "success"
              ? "border-ok/35 text-ink"
              : "border-line-strong text-ink";
        const iconClass = toast.tone === "error" ? "text-danger" : toast.tone === "success" ? "text-ok" : "text-teal";
        return (
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            className={`pointer-events-auto animate-rise flex w-full max-w-sm items-start gap-3 rounded-xl border bg-surface px-3.5 py-3 text-sm shadow-pop ${toneClass}`}
          >
            <Icon size={18} className={`mt-0.5 ${iconClass}`} aria-hidden="true" />
            <p className="min-w-0 flex-1 break-words leading-snug">{toast.message}</p>
            <button
              type="button"
              className="icon-btn -mr-1.5 -mt-1 h-7 w-7"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
