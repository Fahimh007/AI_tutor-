import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  FolderOpen,
  Inbox,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import type {
  DocumentRecordDto,
  DocumentScope,
  DocumentStatus,
} from "@ai-tutor/shared";
import { useAuthStore } from "../stores/auth-store";
import { useCourseStore } from "../stores/course-store";
import { useUiStore } from "../stores/ui-store";
import { api, ApiError, errorMessage, isAbortError, type KnowledgeBaseHealth } from "../lib/api";
import {
  canManageDocument,
  extensionBadge,
  SCOPE_LABELS,
  sourceTypeLabel,
  STATUS_LABELS,
} from "../lib/documents";
import { formatBytes, formatDate, formatNumber, pluralize } from "../lib/format";
import { KnowledgeBaseStatus } from "../components/library/KnowledgeBaseStatus";
import { UploadDocumentDialog } from "../components/library/UploadDocumentDialog";
import { EditDocumentDialog } from "../components/library/EditDocumentDialog";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";

const PAGE_SIZE = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES: DocumentScope[] = ["global", "course", "personal"];
const STATUSES: DocumentStatus[] = ["queued", "processing", "ready", "failed"];

function parseScope(value: string | null): DocumentScope | null {
  return value && (SCOPES as string[]).includes(value) ? (value as DocumentScope) : null;
}

function parseStatus(value: string | null): DocumentStatus | null {
  return value && (STATUSES as string[]).includes(value) ? (value as DocumentStatus) : null;
}

function StatusChip({ status }: { status: DocumentStatus }) {
  if (status === "ready") {
    return (
      <span className="chip chip-ok shrink-0">
        <CheckCircle2 size={13} aria-hidden="true" />
        {STATUS_LABELS.ready}
      </span>
    );
  }
  if (status === "processing") {
    return (
      <span className="chip chip-teal shrink-0">
        <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {STATUS_LABELS.processing}
      </span>
    );
  }
  if (status === "queued") {
    return (
      <span className="chip shrink-0">
        <Clock size={13} aria-hidden="true" />
        {STATUS_LABELS.queued}
      </span>
    );
  }
  return (
    <span className="chip chip-danger shrink-0">
      <TriangleAlert size={13} aria-hidden="true" />
      {STATUS_LABELS.failed}
    </span>
  );
}

interface DocumentRowProps {
  doc: DocumentRecordDto;
  canManage: boolean;
  reindexing: boolean;
  onEdit: (doc: DocumentRecordDto) => void;
  onReindex: (doc: DocumentRecordDto) => void;
  onDelete: (doc: DocumentRecordDto) => void;
}

function DocumentRow({ doc, canManage, reindexing, onEdit, onReindex, onDelete }: DocumentRowProps) {
  const metaParts = [
    doc.originalFilename,
    formatBytes(doc.fileSize),
    doc.pageCount > 0 ? pluralize(doc.pageCount, "page") : null,
    doc.status === "ready" || doc.chunkCount > 0 ? pluralize(doc.chunkCount, "passage") : null,
  ].filter((part): part is string => Boolean(part));

  const tagParts = [
    doc.scope === "course" && doc.courseTitle ? doc.courseTitle : SCOPE_LABELS[doc.scope],
    doc.subject || null,
    doc.topic || null,
    sourceTypeLabel(doc.sourceType),
  ].filter((part): part is string => Boolean(part));

  const busyProcessing = doc.status === "queued" || doc.status === "processing";

  return (
    <li className="list-virtual card flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
      <span
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 font-mono text-[0.65rem] font-semibold tracking-[0.04em] text-ink-soft"
        aria-hidden="true"
      >
        {extensionBadge(doc.extension)}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <h3 className="min-w-0 break-words text-[0.95rem] font-semibold leading-snug text-ink">{doc.title}</h3>
          <StatusChip status={doc.status} />
        </div>

        <p className="mt-1 break-words text-xs leading-relaxed text-muted">{metaParts.join(" · ")}</p>

        <ul className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Document details">
          {tagParts.map((part) => (
            <li key={part} className="chip">
              {part}
            </li>
          ))}
        </ul>

        <p className="mt-2 text-xs text-muted">
          Added {formatDate(doc.createdAt)}
          {doc.uploaderName ? ` by ${doc.uploaderName}` : ""}
          {doc.indexedAt && doc.status === "ready" ? ` · Indexed ${formatDate(doc.indexedAt)}` : ""}
        </p>

        {doc.status === "failed" ? (
          <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-lg bg-danger-soft/60 px-2.5 py-1.5 text-xs leading-relaxed text-ink-soft">
            <TriangleAlert size={13} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
            <span className="min-w-0 break-words">
              Processing failed: {doc.errorMessage ?? "the document couldn’t be read."}
              {canManage ? " Fix the file or metadata, then reindex." : " Ask the owner to reindex it."}
            </span>
          </p>
        ) : null}
      </div>

      {canManage ? (
        <div className="flex shrink-0 items-center gap-0.5 sm:flex-col sm:items-end">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              className="icon-btn"
              onClick={() => onEdit(doc)}
              aria-label={`Edit details for ${doc.title}`}
              title="Edit details"
            >
              <Pencil size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => onReindex(doc)}
              disabled={reindexing || busyProcessing}
              aria-label={
                busyProcessing ? `${doc.title} is already being processed` : `Reindex ${doc.title}`
              }
              title={
                busyProcessing
                  ? "Available once processing finishes"
                  : reindexing
                    ? "Starting reindex…"
                    : "Reindex document"
              }
            >
              {reindexing || doc.status === "processing" ? (
                <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <RefreshCw size={15} aria-hidden="true" />
              )}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn hover:text-danger"
            onClick={() => onDelete(doc)}
            aria-label={`Delete ${doc.title}`}
            title="Delete document"
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </li>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className="card flex items-start gap-3 p-4">
          <div className="skeleton h-11 w-11 rounded-xl" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-2/3" />
            <div className="skeleton h-3 w-1/2" />
            <div className="skeleton h-5 w-40 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function LibraryPage() {
  const user = useAuthStore((state) => state.user);
  const courses = useCourseStore((state) => state.courses);
  const pushToast = useUiStore((state) => state.pushToast);

  const [searchParams, setSearchParams] = useSearchParams();

  const qParam = (searchParams.get("q") ?? "").trim();
  const scopeParam = parseScope(searchParams.get("scope"));
  const statusParam = parseStatus(searchParams.get("status"));
  const rawCourse = searchParams.get("course");
  const courseParam = rawCourse && UUID_RE.test(rawCourse) ? rawCourse : null;
  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const pageParam = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const offset = (pageParam - 1) * PAGE_SIZE;

  const [qInput, setQInput] = useState(qParam);
  const lastPushedQ = useRef(qParam);
  const [docs, setDocs] = useState<DocumentRecordDto[]>([]);
  const [total, setTotal] = useState(0);
  const [listStatus, setListStatus] = useState<"loading" | "ready" | "error">("loading");
  const [listError, setListError] = useState<string | null>(null);
  const [health, setHealth] = useState<KnowledgeBaseHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [editing, setEditing] = useState<DocumentRecordDto | null>(null);
  const [deleting, setDeleting] = useState<DocumentRecordDto | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reindexingId, setReindexingId] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Library · The Study";
  }, []);

  const updateParams = useCallback(
    (patch: Record<string, string | null>, options?: { replace?: boolean }) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value === null || value === "") next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: options?.replace ?? false },
      );
    },
    [setSearchParams],
  );

  const triggerRefresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);

  /* ------------------------------ URL ← → search box ------------------------ */

  // Reflect external URL changes (back/forward, "Clear filters") into the search box.
  useEffect(() => {
    if (qParam !== lastPushedQ.current) {
      lastPushedQ.current = qParam;
      setQInput(qParam);
    }
  }, [qParam]);

  // Debounce typing into the URL so the view stays shareable without firing a request per keypress.
  useEffect(() => {
    const nextQ = qInput.trim();
    if (nextQ === qParam) return;
    const timer = window.setTimeout(() => {
      lastPushedQ.current = nextQ;
      updateParams({ q: nextQ || null, page: null }, { replace: true });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [qInput, qParam, updateParams]);

  /* -------------------------------- Fetching ------------------------------- */

  const queryKey = `${qParam}|${scopeParam ?? ""}|${statusParam ?? ""}|${courseParam ?? ""}|${pageParam}`;
  const lastKeyRef = useRef(queryKey);

  useEffect(() => {
    const controller = new AbortController();
    const keyChanged = lastKeyRef.current !== queryKey;
    lastKeyRef.current = queryKey;
    if (keyChanged) {
      setDocs([]);
      setTotal(0);
    }
    setListStatus("loading");
    setListError(null);
    api.documents
      .list(
        {
          q: qParam || undefined,
          scope: scopeParam ?? undefined,
          status: statusParam ?? undefined,
          courseId: courseParam ?? undefined,
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal,
      )
      .then((response) => {
        if (controller.signal.aborted) return;
        setDocs(response.items);
        setTotal(response.total);
        setListStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setListStatus("error");
        setListError(errorMessage(error));
      });
    return () => controller.abort();
  }, [queryKey, qParam, scopeParam, statusParam, courseParam, offset, refreshTick]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setHealthLoading(true);
    api.knowledgeBase
      .health(controller.signal)
      .then((result) => {
        if (!active) return;
        setHealth(result);
        setHealthError(null);
      })
      .catch((error: unknown) => {
        if (!active || isAbortError(error)) return;
        setHealthError(errorMessage(error));
      })
      .finally(() => {
        if (active) setHealthLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshTick]);

  // Keep polling while documents or ingestion jobs are still being processed.
  const hasPending =
    docs.some((doc) => doc.status === "queued" || doc.status === "processing") ||
    (health ? health.ingestion.queued + health.ingestion.processing > 0 : false);

  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(triggerRefresh, 2500);
    return () => window.clearInterval(timer);
  }, [hasPending, triggerRefresh]);

  // If deletions or filter changes push the current page past the end, step back to the last valid page.
  useEffect(() => {
    if (listStatus !== "ready" || docs.length > 0 || total === 0 || pageParam <= 1) return;
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (pageParam > lastPage) {
      updateParams({ page: lastPage > 1 ? String(lastPage) : null }, { replace: true });
    }
  }, [listStatus, docs.length, total, pageParam, updateParams]);

  /* -------------------------------- Derived -------------------------------- */

  const hasFilters = Boolean(qParam || scopeParam || statusParam || courseParam);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 || docs.length === 0 ? 0 : offset + 1;
  const rangeEnd = offset + docs.length;
  const showSkeleton = listStatus === "loading" && docs.length === 0;
  const refetching = listStatus === "loading" && docs.length > 0;

  const courseOptions = useMemo(() => {
    if (!courseParam || courses.some((course) => course.id === courseParam)) return courses;
    return [...courses, { id: courseParam, title: "Selected course" }];
  }, [courses, courseParam]);

  const clearFilters = () => {
    lastPushedQ.current = "";
    setQInput("");
    updateParams({ q: null, scope: null, status: null, course: null, page: null });
  };

  /* -------------------------------- Handlers ------------------------------- */

  const handleUploaded = (doc: DocumentRecordDto, message: string) => {
    setUploadOpen(false);
    pushToast(message || "Upload received. Processing has started.", "success");

    // Make sure the new document is visible under the current filters and on the first page.
    const patch: Record<string, string | null> = { page: null };
    let filtersChanged = false;
    if (scopeParam && scopeParam !== doc.scope) {
      patch.scope = null;
      filtersChanged = true;
    }
    if (statusParam && statusParam !== "queued" && statusParam !== "processing") {
      patch.status = null;
      filtersChanged = true;
    }
    if (qParam) {
      patch.q = null;
      lastPushedQ.current = "";
      setQInput("");
      filtersChanged = true;
    }
    if (courseParam && doc.courseId !== courseParam) {
      patch.course = null;
      filtersChanged = true;
    }
    if (filtersChanged || pageParam > 1) updateParams(patch, { replace: true });
    triggerRefresh();
  };

  const handleSaved = (updated: DocumentRecordDto) => {
    setEditing(null);
    setDocs((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    pushToast("Document details updated.", "success");
    triggerRefresh();
  };

  const handleReindex = async (doc: DocumentRecordDto) => {
    if (reindexingId) return;
    setReindexingId(doc.id);
    try {
      const result = await api.documents.reindex(doc.id);
      setDocs((current) => current.map((item) => (item.id === doc.id ? result.document : item)));
      pushToast(result.message || "Reindexing started.", "success");
      triggerRefresh();
    } catch (error) {
      pushToast(errorMessage(error), "error");
      triggerRefresh();
    } finally {
      setReindexingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const target = deleting;
    try {
      await api.documents.remove(target.id);
      setDocs((current) => current.filter((item) => item.id !== target.id));
      setTotal((current) => Math.max(0, current - 1));
      setDeleting(null);
      pushToast("Document deleted.", "success");
      triggerRefresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setDocs((current) => current.filter((item) => item.id !== target.id));
        setDeleting(null);
        pushToast("That document was already removed.", "info");
        triggerRefresh();
      } else {
        setDeleteError(errorMessage(error));
      }
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow">Library</p>
            <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
              Course materials
            </h1>
            <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
              Documents here become the evidence the tutor cites. Manage what’s indexed, check how it’s processed, and
              fix anything that needs attention.
            </p>
          </div>
          <button type="button" className="btn btn-primary shrink-0" onClick={() => setUploadOpen(true)}>
            <Upload size={16} aria-hidden="true" />
            Upload document
          </button>
        </header>

        <div className="mt-6">
          <KnowledgeBaseStatus
            health={health}
            error={healthError}
            loading={healthLoading}
            onRefresh={triggerRefresh}
          />
        </div>

        <section aria-labelledby="documents-heading" className="mt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="documents-heading" className="font-display text-2xl font-semibold tracking-[-0.015em] text-ink">
              Documents
            </h2>
            {listStatus === "ready" || docs.length > 0 ? (
              <p className="text-xs tabular-nums text-muted" aria-live="polite">
                {total === 0
                  ? "No documents"
                  : `Showing ${formatNumber(rangeStart)}–${formatNumber(rangeEnd)} of ${pluralize(total, "document")}`}
              </p>
            ) : null}
          </div>

          {/* Filters */}
          <form
            role="search"
            aria-label="Filter documents"
            className="mt-4 grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
            onSubmit={(event) => event.preventDefault()}
          >
            <div className="relative min-w-0">
              <label htmlFor="documents-search" className="sr-only">
                Search documents
              </label>
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                id="documents-search"
                name="q"
                type="search"
                className="field field-sm h-10 w-full pl-9 pr-9"
                placeholder="Search titles, subjects, topics…"
                value={qInput}
                onChange={(event) => setQInput(event.target.value)}
                maxLength={100}
                autoComplete="off"
              />
              {qInput ? (
                <button
                  type="button"
                  className="icon-btn absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                  onClick={() => setQInput("")}
                  aria-label="Clear search text"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div>
              <label htmlFor="documents-scope" className="sr-only">
                Filter by visibility
              </label>
              <select
                id="documents-scope"
                name="scope"
                className="field field-sm h-10 w-full py-0 sm:w-40"
                value={scopeParam ?? ""}
                onChange={(event) => updateParams({ scope: event.target.value || null, page: null })}
              >
                <option value="">Any visibility</option>
                <option value="personal">Personal</option>
                <option value="course">Course</option>
                <option value="global">Global library</option>
              </select>
            </div>

            <div>
              <label htmlFor="documents-status" className="sr-only">
                Filter by status
              </label>
              <select
                id="documents-status"
                name="status"
                className="field field-sm h-10 w-full py-0 sm:w-36"
                value={statusParam ?? ""}
                onChange={(event) => updateParams({ status: event.target.value || null, page: null })}
              >
                <option value="">Any status</option>
                <option value="ready">Ready</option>
                <option value="queued">Queued</option>
                <option value="processing">Processing</option>
                <option value="failed">Failed</option>
              </select>
            </div>

            <div>
              <label htmlFor="documents-course" className="sr-only">
                Filter by course
              </label>
              <select
                id="documents-course"
                name="course"
                className="field field-sm h-10 w-full py-0 sm:w-44"
                value={courseParam ?? ""}
                onChange={(event) => updateParams({ course: event.target.value || null, page: null })}
              >
                <option value="">All courses</option>
                {courseOptions.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </div>
          </form>

          {hasFilters ? (
            <div className="mt-2.5 flex items-center gap-2">
              <button type="button" className="btn btn-ghost btn-sm -ml-2 text-xs" onClick={clearFilters}>
                <X size={14} aria-hidden="true" />
                Clear filters
              </button>
            </div>
          ) : null}

          {/* Results */}
          <div className="mt-4" aria-busy={listStatus === "loading"}>
            {showSkeleton ? <ListSkeleton /> : null}

            {listStatus === "error" && docs.length === 0 ? (
              <div className="card flex flex-col items-center px-6 py-10 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
                  <TriangleAlert size={20} aria-hidden="true" />
                </span>
                <h3 className="mt-3 font-display text-xl font-semibold text-ink">We couldn’t load your documents</h3>
                <p role="alert" className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-soft">
                  {listError ?? "Please try again in a moment."}
                </p>
                <button type="button" className="btn btn-secondary mt-4" onClick={triggerRefresh}>
                  <RefreshCw size={15} aria-hidden="true" />
                  Try again
                </button>
              </div>
            ) : null}

            {listStatus === "error" && docs.length > 0 ? (
              <p role="alert" className="mb-3 rounded-xl border border-danger/30 bg-danger-soft/50 px-3 py-2 text-sm text-ink-soft">
                Couldn’t refresh the list: {listError ?? "unknown error."}{" "}
                <button type="button" className="font-semibold underline underline-offset-2" onClick={triggerRefresh}>
                  Try again
                </button>
              </p>
            ) : null}

            {listStatus === "ready" && docs.length === 0 ? (
              <div className="card flex flex-col items-center px-6 py-12 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-soft text-teal-strong dark:text-teal">
                  {hasFilters ? <Inbox size={22} aria-hidden="true" /> : <FolderOpen size={22} aria-hidden="true" />}
                </span>
                <h3 className="mt-3 font-display text-xl font-semibold text-ink">
                  {hasFilters ? "No documents match these filters" : "No documents yet"}
                </h3>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-muted">
                  {hasFilters
                    ? "Try a different search term, or clear the filters to see everything you can access."
                    : "Upload lecture notes, textbook chapters or handouts. Once processed, the tutor cites them in its answers."}
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {hasFilters ? (
                    <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                      Clear filters
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-primary" onClick={() => setUploadOpen(true)}>
                    <Upload size={16} aria-hidden="true" />
                    Upload document
                  </button>
                </div>
              </div>
            ) : null}

            {docs.length > 0 ? (
              <ul className={`space-y-2.5 transition-opacity duration-150 ${refetching ? "opacity-60" : ""}`}>
                {docs.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    doc={doc}
                    canManage={canManageDocument(doc, user, courses)}
                    reindexing={reindexingId === doc.id}
                    onEdit={setEditing}
                    onReindex={(target) => void handleReindex(target)}
                    onDelete={(target) => {
                      setDeleteError(null);
                      setDeleting(target);
                    }}
                  />
                ))}
              </ul>
            ) : null}
          </div>

          {/* Pagination */}
          {total > PAGE_SIZE ? (
            <nav aria-label="Document pages" className="mt-6 flex items-center justify-between gap-3">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => updateParams({ page: pageParam - 1 > 1 ? String(pageParam - 1) : null })}
                disabled={pageParam <= 1}
                aria-label="Previous page"
              >
                <ChevronLeft size={15} aria-hidden="true" />
                Previous
              </button>
              <p className="text-xs tabular-nums text-muted" aria-live="polite">
                Page {formatNumber(pageParam)} of {formatNumber(totalPages)}
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => updateParams({ page: String(pageParam + 1) })}
                disabled={pageParam >= totalPages}
                aria-label="Next page"
              >
                Next
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </nav>
          ) : null}
        </section>

        <p className="mt-10 flex items-start gap-2 text-xs leading-relaxed text-muted">
          <FileText size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          Supported formats: PDF, TXT, Markdown, DOCX and HTML. Scanned PDFs without selectable text can’t be indexed.
        </p>
      </div>

      {uploadOpen ? (
        <UploadDocumentDialog
          user={user}
          courses={courses}
          initialCourseId={courseParam}
          onClose={() => setUploadOpen(false)}
          onUploaded={handleUploaded}
        />
      ) : null}

      {editing ? (
        <EditDocumentDialog document={editing} onClose={() => setEditing(null)} onSaved={handleSaved} />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete document?"
        description={
          <p>
            <span className="font-medium text-ink">“{deleting?.title ?? ""}”</span> and all of its indexed passages
            will be removed from the knowledge base. The tutor will no longer cite it. This can’t be undone.
          </p>
        }
        confirmLabel="Delete document"
        busyLabel="Deleting…"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (deleteBusy) return;
          setDeleting(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}
