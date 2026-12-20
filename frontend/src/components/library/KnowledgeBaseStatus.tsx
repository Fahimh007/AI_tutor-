import { Database, RefreshCw, TriangleAlert } from "lucide-react";
import type { KnowledgeBaseHealth } from "../../lib/api";
import { formatNumber, formatRelativeTime } from "../../lib/format";

interface KnowledgeBaseStatusProps {
  health: KnowledgeBaseHealth | null;
  error: string | null;
  loading: boolean;
  onRefresh: () => void;
}

interface StatProps {
  label: string;
  value: string;
  hint?: string;
  tone?: "danger";
}

function Stat({ label, value, hint, tone }: StatProps) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 px-3 py-2.5">
      <dt className="text-2xs font-semibold uppercase tracking-[0.08em] text-muted">{label}</dt>
      <dd className={`mt-1 font-display text-2xl font-semibold leading-none tabular-nums ${tone === "danger" ? "text-danger" : "text-ink"}`}>
        {value}
      </dd>
      {hint ? <dd className="mt-1 text-xs leading-snug text-muted">{hint}</dd> : null}
    </div>
  );
}

/** Compact health summary for the RAG stack: Chroma, embeddings, index compatibility and queue. */
export function KnowledgeBaseStatus({ health, error, loading, onRefresh }: KnowledgeBaseStatusProps) {
  const indexingNow = health ? health.ingestion.queued + health.ingestion.processing : 0;
  const failedJobs = health?.ingestion.failed ?? 0;
  const indexUpdated = health?.knowledgeBase.indexing?.updatedAt;

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="kb-status-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="kb-status-heading" className="font-display text-lg font-semibold text-ink">
            Knowledge base
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Live status of the vector store, embeddings and the processing queue.
          </p>
        </div>
        <button
          type="button"
          className="icon-btn shrink-0"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Refresh knowledge base status"
          title="Refresh status"
        >
          <RefreshCw
            size={16}
            className={loading ? "animate-spin motion-reduce:animate-none" : ""}
            aria-hidden="true"
          />
        </button>
      </div>

      {error ? (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft/50 px-3 py-2 text-sm leading-relaxed text-ink-soft">
          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      ) : null}

      {!health && loading ? (
        <div className="mt-4 space-y-3" aria-hidden="true">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="skeleton h-[4.6rem] rounded-xl" />
            ))}
          </div>
          <div className="skeleton h-6 w-3/4 rounded-full" />
        </div>
      ) : null}

      {health ? (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Stat label="Ready documents" value={formatNumber(health.knowledgeBase.readyDocuments)} />
            <Stat label="Indexed chunks" value={formatNumber(health.knowledgeBase.indexedChunks)} />
            <Stat
              label="Indexing now"
              value={formatNumber(indexingNow)}
              hint={indexingNow > 0 ? "Updates automatically" : undefined}
            />
            <Stat
              label="Failed jobs"
              value={formatNumber(failedJobs)}
              tone={failedJobs > 0 ? "danger" : undefined}
              hint={failedJobs > 0 ? "Reindex the document" : undefined}
            />
          </dl>

          <ul className="mt-3.5 flex flex-wrap items-center gap-1.5" aria-label="Knowledge base components">
            <li className={`chip ${health.chroma.ok ? "chip-ok" : "chip-danger"}`}>
              <Database size={13} aria-hidden="true" />
              Chroma {health.chroma.ok ? "online" : "offline"}
            </li>
            <li className={`chip ${health.embeddings.configured ? (health.knowledgeBase.compatible ? "chip-teal" : "chip-amber") : "chip-danger"}`}>
              Embeddings:{" "}
              <span translate="no">
                {health.embeddings.provider}/{health.embeddings.model}
              </span>
              {health.embeddings.dimension ? ` · ${health.embeddings.dimension}d` : ""}
            </li>
            <li className={`chip ${health.webSearch.configured ? "chip-amber" : ""}`}>
              Web search: {health.webSearch.configured ? health.webSearch.provider : "off"}
            </li>
            <li className="chip">
              Collection: <span translate="no">{health.chroma.collection}</span>
            </li>
          </ul>

          {health.ok ? (
            <p className="mt-3 text-xs leading-relaxed text-muted">
              {health.message}
              {indexUpdated ? ` Index last updated ${formatRelativeTime(indexUpdated)}.` : ""}
            </p>
          ) : (
            <div
              role="status"
              className="mt-3 flex items-start gap-2 rounded-xl border border-amber/35 bg-amber-soft/55 px-3 py-2 text-sm leading-relaxed text-ink-soft"
            >
              <TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
              <div className="min-w-0 break-words">
                <p>{health.message}</p>
                {!health.chroma.ok && health.chroma.error ? (
                  <p className="mt-0.5 text-xs text-muted">{health.chroma.error}</p>
                ) : null}
                {health.knowledgeBase.compatible ? null : health.knowledgeBase.indexing ? (
                  <p className="mt-0.5 text-xs text-muted">
                    Index built with{" "}
                    <span translate="no">
                      {health.knowledgeBase.indexing.provider}/{health.knowledgeBase.indexing.model}
                    </span>
                    . Reindex any document (or the whole library, one by one) to rebuild it.
                  </p>
                ) : null}
              </div>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
