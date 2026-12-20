import { useId, useState, type FormEvent } from "react";
import { Loader2, Plus, X } from "lucide-react";
import type { Course, CreateCourseInput } from "@ai-tutor/shared";
import { api, errorMessage, fieldErrors } from "../../lib/api";
import { Dialog } from "../ui/Dialog";

interface CreateCourseDialogProps {
  onClose: () => void;
  onCreated: (course: Course) => void;
}

type FieldKey = "title" | "subject" | "gradeLevel" | "description";

/** Creates a new course (teachers and administrators). Mounted only while open. */
export function CreateCourseDialog({ onClose, onCreated }: CreateCourseDialogProps) {
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [gradeLevel, setGradeLevel] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitError(null);
    const nextErrors: Partial<Record<FieldKey, string>> = {};
    if (title.trim().length < 2) nextErrors.title = "Enter a course title (at least 2 characters).";
    if (subject.trim().length < 2) nextErrors.subject = "Enter a subject (at least 2 characters).";
    if (description.trim().length > 2000) nextErrors.description = "Keep the description under 2,000 characters.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const input: CreateCourseInput = {
      title: title.trim(),
      subject: subject.trim(),
      description: description.trim(),
      ...(gradeLevel.trim() ? { gradeLevel: gradeLevel.trim() } : {}),
    };

    setBusy(true);
    try {
      const { course } = await api.courses.create(input);
      onCreated(course);
    } catch (error) {
      const mapped = fieldErrors(error) as Partial<Record<FieldKey, string>>;
      if (Object.keys(mapped).length > 0) setErrors(mapped);
      setSubmitError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => undefined : onClose} labelledBy={headingId}>
      <div className="sheet-head">
        <div className="min-w-0">
          <h2 id={headingId} className="font-display text-xl font-semibold text-ink">
            Create a course
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            You’ll be its owner and can enroll students and upload shared materials.
          </p>
        </div>
        <button
          type="button"
          className="icon-btn -mr-2 -mt-1 shrink-0"
          onClick={onClose}
          disabled={busy}
          aria-label="Close create course dialog"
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
              Course title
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
              placeholder="e.g. Physics 101 — Mechanics"
              maxLength={140}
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
                placeholder="e.g. Physics"
                maxLength={100}
                required
                autoComplete="off"
                disabled={busy}
                aria-invalid={errors.subject ? true : undefined}
                aria-describedby={errors.subject ? `${uid}-subject-error` : undefined}
              />
              {errors.subject ? (
                <p id={`${uid}-subject-error`} role="alert" className="field-error">
                  {errors.subject}
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor={`${uid}-grade`} className="label">
                Level <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                id={`${uid}-grade`}
                name="gradeLevel"
                type="text"
                className="field"
                value={gradeLevel}
                onChange={(event) => setGradeLevel(event.target.value)}
                placeholder="e.g. Undergraduate"
                maxLength={60}
                autoComplete="off"
                disabled={busy}
              />
            </div>
          </div>

          <div>
            <label htmlFor={`${uid}-description`} className="label">
              Description <span className="font-normal text-muted">(optional)</span>
            </label>
            <textarea
              id={`${uid}-description`}
              name="description"
              className="field min-h-24 resize-y"
              rows={3}
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                setErrors((current) => ({ ...current, description: undefined }));
              }}
              placeholder="What will students learn in this course?"
              maxLength={2000}
              disabled={busy}
              aria-invalid={errors.description ? true : undefined}
            />
            {errors.description ? (
              <p role="alert" className="field-error">
                {errors.description}
              </p>
            ) : null}
          </div>
        </div>

        <div className="sheet-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? (
              <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Plus size={16} aria-hidden="true" />
            )}
            {busy ? "Creating…" : "Create course"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
