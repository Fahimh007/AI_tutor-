import { useId, useState, type FormEvent } from "react";
import { Check, Loader2, X } from "lucide-react";
import type { DocumentRecordDto, SourceType, UpdateDocumentInput } from "@ai-tutor/shared";
import { api, errorMessage, fieldErrors } from "../../lib/api";
import { SOURCE_TYPE_OPTIONS } from "../../lib/documents";
import { Dialog } from "../ui/Dialog";

interface EditDocumentDialogProps {
  document: DocumentRecordDto;
  onClose: () => void;
  onSaved: (document: DocumentRecordDto) => void;
}

type FieldKey = "title" | "subject" | "topic" | "sourceType";

/** Metadata editor for documents the user can manage. Mounted only while open. */
export function EditDocumentDialog({ document, onClose, onSaved }: EditDocumentDialogProps) {
  const uid = useId();
  const titleId = `${uid}-heading`;
  const [title, setTitle] = useState(document.title);
  const [subject, setSubject] = useState(document.subject);
  const [topic, setTopic] = useState(document.topic);
  const [sourceType, setSourceType] = useState<SourceType>(document.sourceType);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const buildPatch = (): UpdateDocumentInput => {
    const patch: UpdateDocumentInput = {};
    const nextTitle = title.trim();
    if (nextTitle && nextTitle !== document.title) patch.title = nextTitle;
    if (subject.trim() !== document.subject) patch.subject = subject.trim();
    if (topic.trim() !== document.topic) patch.topic = topic.trim();
    if (sourceType !== document.sourceType) patch.sourceType = sourceType;
    return patch;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitError(null);
    const nextErrors: Partial<Record<FieldKey, string>> = {};
    if (!title.trim()) nextErrors.title = "Enter a title for this document.";
    if (subject.trim().length > 120) nextErrors.subject = "Keep the subject under 120 characters.";
    if (topic.trim().length > 160) nextErrors.topic = "Keep the topic under 160 characters.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const patch = buildPatch();
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }

    setBusy(true);
    try {
      const { document: updated } = await api.documents.update(document.id, patch);
      onSaved(updated);
    } catch (error) {
      const mapped = fieldErrors(error) as Partial<Record<FieldKey, string>>;
      if (Object.keys(mapped).length > 0) setErrors(mapped);
      setSubmitError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => undefined : onClose} labelledBy={titleId}>
      <div className="sheet-head">
        <div className="min-w-0">
          <h2 id={titleId} className="font-display text-xl font-semibold text-ink">
            Edit details
          </h2>
          <p className="mt-1 break-all text-sm leading-relaxed text-muted">{document.originalFilename}</p>
        </div>
        <button
          type="button"
          className="icon-btn -mr-2 -mt-1 shrink-0"
          onClick={onClose}
          disabled={busy}
          aria-label="Close edit dialog"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="sheet-body space-y-4">
          {submitError ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft/60 px-3 py-2 text-sm leading-relaxed text-ink-soft">
              {submitError}
            </p>
          ) : null}

          <div>
            <label htmlFor={`${uid}-title`} className="label">
              Title
            </label>
            <input
              id={`${uid}-title`}
              name="title"
              type="text"
              className="field"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setErrors((current) => ({ ...current, title: undefined }));
              }}
              maxLength={200}
              required
              autoComplete="off"
              disabled={busy}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={errors.title ? `${uid}-title-error` : undefined}
            />
            {errors.title ? (
              <p id={`${uid}-title-error`} role="alert" className="field-error">
                {errors.title}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${uid}-subject`} className="label">
                Subject
              </label>
              <input
                id={`${uid}-subject`}
                name="subject"
                type="text"
                className="field"
                value={subject}
                onChange={(event) => {
                  setSubject(event.target.value);
                  setErrors((current) => ({ ...current, subject: undefined }));
                }}
                maxLength={120}
                autoComplete="off"
                disabled={busy}
                aria-invalid={errors.subject ? true : undefined}
              />
              {errors.subject ? (
                <p role="alert" className="field-error">
                  {errors.subject}
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor={`${uid}-topic`} className="label">
                Topic
              </label>
              <input
                id={`${uid}-topic`}
                name="topic"
                type="text"
                className="field"
                value={topic}
                onChange={(event) => {
                  setTopic(event.target.value);
                  setErrors((current) => ({ ...current, topic: undefined }));
                }}
                maxLength={160}
                autoComplete="off"
                disabled={busy}
                aria-invalid={errors.topic ? true : undefined}
              />
              {errors.topic ? (
                <p role="alert" className="field-error">
                  {errors.topic}
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <label htmlFor={`${uid}-source-type`} className="label">
              Document type
            </label>
            <select
              id={`${uid}-source-type`}
              name="sourceType"
              className="field"
              value={sourceType}
              onChange={(event) => setSourceType(event.target.value as SourceType)}
              disabled={busy}
            >
              {SOURCE_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Changes apply to future searches right away. The file itself and its indexed passages stay the same.
          </p>
        </div>

        <div className="sheet-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? (
              <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Check size={16} aria-hidden="true" />
            )}
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
