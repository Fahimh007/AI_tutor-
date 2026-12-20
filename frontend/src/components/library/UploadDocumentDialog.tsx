import { useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { FileUp, Loader2, X } from "lucide-react";
import type {
  Course,
  DocumentRecordDto,
  DocumentScope,
  SourceType,
  UploadDocumentInput,
  User,
} from "@ai-tutor/shared";
import { api, ApiError, errorMessage, fieldError, fieldErrors } from "../../lib/api";
import {
  ACCEPT_ATTRIBUTE,
  CLIENT_MAX_UPLOAD_MB,
  SOURCE_TYPE_OPTIONS,
  validateUploadCandidate,
} from "../../lib/documents";
import { formatBytes } from "../../lib/format";
import { Dialog } from "../ui/Dialog";

interface UploadDocumentDialogProps {
  user: User | null;
  courses: Course[];
  initialCourseId?: string | null;
  onClose: () => void;
  onUploaded: (document: DocumentRecordDto, message: string) => void;
}

type FieldKey = "file" | "scope" | "courseId" | "title" | "subject" | "topic" | "sourceType";

/** Upload form for the Library. Mounted only while open so the form always starts fresh. */
export function UploadDocumentDialog({
  user,
  courses,
  initialCourseId,
  onClose,
  onUploaded,
}: UploadDocumentDialogProps) {
  const uid = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canGlobal = user?.role === "admin";
  const coursePreselected = Boolean(initialCourseId && courses.some((course) => course.id === initialCourseId));

  const scopeOptions: DocumentScope[] = [
    "personal",
    ...(courses.length > 0 ? (["course"] as const) : []),
    ...(canGlobal ? (["global"] as const) : []),
  ];

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState<DocumentScope>(coursePreselected ? "course" : "personal");
  const [courseId, setCourseId] = useState(coursePreselected && initialCourseId ? initialCourseId : "");
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [sourceType, setSourceType] = useState<SourceType>("other");
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearError = (key: FieldKey) =>
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected);
    if (selected) {
      const problem = validateUploadCandidate(selected);
      setErrors((current) => ({ ...current, ...(problem ? { file: problem } : { file: undefined }) }));
    } else {
      clearError("file");
    }
  };

  const handleScopeChange = (next: DocumentScope) => {
    setScope(next);
    clearError("scope");
    clearError("courseId");
    if (next === "course") {
      if (!courseId && courses.length === 1) setCourseId(courses[0].id);
    } else {
      setCourseId("");
    }
  };

  const validate = (): Partial<Record<FieldKey, string>> => {
    const next: Partial<Record<FieldKey, string>> = {};
    if (!file) {
      next.file = "Choose a document file to upload.";
    } else {
      const problem = validateUploadCandidate(file);
      if (problem) next.file = problem;
    }
    if (scope === "course" && !courseId) next.courseId = "Choose which course this document belongs to.";
    if (title.trim().length > 200) next.title = "Keep the title under 200 characters.";
    if (subject.trim().length > 120) next.subject = "Keep the subject under 120 characters.";
    if (topic.trim().length > 160) next.topic = "Keep the topic under 160 characters.";
    return next;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitError(null);
    const found = validate();
    setErrors(found);
    const firstInvalid = Object.keys(found)[0] as FieldKey | undefined;
    if (firstInvalid || !file) {
      if (firstInvalid === "file") fileInputRef.current?.focus();
      return;
    }

    const input: UploadDocumentInput = {
      scope,
      ...(title.trim() ? { title: title.trim() } : {}),
      ...(scope === "course" ? { courseId } : {}),
      ...(subject.trim() ? { subject: subject.trim() } : {}),
      ...(topic.trim() ? { topic: topic.trim() } : {}),
      sourceType,
    };

    setBusy(true);
    try {
      const result = await api.documents.upload(file, input);
      onUploaded(result.document, result.message);
    } catch (error) {
      const mapped = fieldErrors(error);
      if (Object.keys(mapped).length > 0) {
        setErrors(mapped as Partial<Record<FieldKey, string>>);
        if (!mapped.file) setSubmitError(errorMessage(error));
      } else {
        const hint = fieldError(error, "file");
        if (hint) setErrors({ file: hint });
        setSubmitError(
          error instanceof ApiError && error.status === 413
            ? `That file is too large. The limit is ${CLIENT_MAX_UPLOAD_MB} MB.`
            : errorMessage(error),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const titleId = `${uid}-title`;
  const hasErrors = Object.values(errors).some(Boolean);

  return (
    <Dialog open onClose={busy ? () => undefined : onClose} labelledBy={titleId}>
      <div className="sheet-head">
        <div className="min-w-0">
          <h2 id={titleId} className="font-display text-xl font-semibold text-ink">
            Upload a document
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            We’ll extract the text, split it into passages and index it for cited answers.
          </p>
        </div>
        <button
          type="button"
          className="icon-btn -mr-2 -mt-1 shrink-0"
          onClick={onClose}
          disabled={busy}
          aria-label="Close upload dialog"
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

          {/* File */}
          <div>
            <label htmlFor={`${uid}-file`} className="label">
              Document file
            </label>
            <input
              ref={fileInputRef}
              id={`${uid}-file`}
              name="file"
              type="file"
              accept={ACCEPT_ATTRIBUTE}
              onChange={handleFileChange}
              disabled={busy}
              aria-invalid={errors.file ? true : undefined}
              aria-describedby={`${uid}-file-hint${errors.file ? ` ${uid}-file-error` : ""}`}
              className="peer sr-only"
            />
            <label
              htmlFor={`${uid}-file`}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border border-dashed px-3.5 py-3 transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus ${
                errors.file ? "border-danger bg-danger-soft/30" : "border-line-strong bg-surface-2/50 hover:border-teal/60 hover:bg-surface-2"
              } ${busy ? "pointer-events-none opacity-60" : ""}`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-soft text-teal-strong dark:text-teal">
                <FileUp size={19} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">
                  {file ? file.name : "Choose a file"}
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  {file ? formatBytes(file.size) : `PDF, TXT, MD, DOCX, or HTML up to ${CLIENT_MAX_UPLOAD_MB} MB`}
                </span>
              </span>
            </label>
            <p id={`${uid}-file-hint`} className="hint">
              Scanned PDFs without selectable text can’t be read.
            </p>
            {errors.file ? (
              <p id={`${uid}-file-error`} role="alert" className="field-error">
                {errors.file}
              </p>
            ) : null}
          </div>

          {/* Title */}
          <div>
            <label htmlFor={`${uid}-title-input`} className="label">
              Title <span className="font-normal text-muted">(optional)</span>
            </label>
            <input
              id={`${uid}-title-input`}
              name="title"
              type="text"
              className="field"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                clearError("title");
              }}
              placeholder="Defaults to the file name"
              maxLength={200}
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

          {/* Scope + course */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${uid}-scope`} className="label">
                Who can search it
              </label>
              <select
                id={`${uid}-scope`}
                name="scope"
                className="field"
                value={scope}
                onChange={(event) => handleScopeChange(event.target.value as DocumentScope)}
                disabled={busy}
                aria-describedby={`${uid}-scope-hint`}
                aria-invalid={errors.scope ? true : undefined}
              >
                {scopeOptions.map((option) => (
                  <option key={option} value={option}>
                    {option === "personal" ? "Just me (personal)" : option === "course" ? "A course I’m in" : "Everyone (global library)"}
                  </option>
                ))}
              </select>
            </div>
            {scope === "course" ? (
              <div>
                <label htmlFor={`${uid}-course`} className="label">
                  Course
                </label>
                <select
                  id={`${uid}-course`}
                  name="courseId"
                  className="field"
                  value={courseId}
                  onChange={(event) => {
                    setCourseId(event.target.value);
                    clearError("courseId");
                  }}
                  disabled={busy}
                  aria-invalid={errors.courseId ? true : undefined}
                  aria-describedby={errors.courseId ? `${uid}-course-error` : undefined}
                >
                  <option value="">Select a course…</option>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </select>
                {errors.courseId ? (
                  <p id={`${uid}-course-error`} role="alert" className="field-error">
                    {errors.courseId}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
          <p id={`${uid}-scope-hint`} className="-mt-2 text-xs leading-relaxed text-muted">
            {scope === "personal"
              ? "Only you can see and search personal documents."
              : scope === "course"
                ? "Students enrolled in the course, its teachers and admins can search it."
                : "Every signed-in user can search global library documents."}
          </p>

          {/* Subject + topic */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor={`${uid}-subject`} className="label">
                Subject <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                id={`${uid}-subject`}
                name="subject"
                type="text"
                className="field"
                value={subject}
                onChange={(event) => {
                  setSubject(event.target.value);
                  clearError("subject");
                }}
                placeholder={scope === "course" ? "Defaults to the course subject" : "e.g. Physics"}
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
                Topic <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                id={`${uid}-topic`}
                name="topic"
                type="text"
                className="field"
                value={topic}
                onChange={(event) => {
                  setTopic(event.target.value);
                  clearError("topic");
                }}
                placeholder="e.g. Newton’s laws"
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

          {/* Source type */}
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
        </div>

        <div className="sheet-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? (
              <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <FileUp size={16} aria-hidden="true" />
            )}
            {busy ? "Uploading…" : "Upload and process"}
          </button>
        </div>
        {hasErrors ? (
          <p className="sr-only" role="alert">
            Please fix the highlighted fields.
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
