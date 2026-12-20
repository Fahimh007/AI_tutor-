import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** id of the element that names the dialog (title). */
  labelledBy?: string;
  /** aria-label when there is no visible title element. */
  label?: string;
  variant?: "sheet" | "drawer";
  className?: string;
  children: ReactNode;
}

/**
 * Modal built on the native <dialog> element: `showModal()` provides focus trapping,
 * Escape-to-close, inert background content and focus restoration for free.
 * Children are mounted only while open so forms start fresh each time.
 */
export function Dialog({ open, onClose, labelledBy, label, variant = "sheet", className, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Close if the dialog is removed from the DOM while open (e.g. route change).
  useEffect(
    () => () => {
      const dialog = ref.current;
      if (dialog?.open) dialog.close();
    },
    [],
  );

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    // Clicks on the backdrop target the <dialog> element itself; clicks inside content do not.
    if (event.target === event.currentTarget) onClose();
  };

  return (
    <dialog
      ref={ref}
      className={[variant === "sheet" ? "sheet" : "drawer", className ?? ""].join(" ").trim()}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      onClose={() => {
        if (open) onClose();
      }}
      onClick={handleBackdropClick}
    >
      {open ? children : null}
    </dialog>
  );
}
