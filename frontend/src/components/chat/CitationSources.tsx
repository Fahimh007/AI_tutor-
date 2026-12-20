import { useId } from "react";
import { BookOpen, ExternalLink, Globe } from "lucide-react";
import type { RagSource, Source, WebSource } from "@ai-tutor/shared";
import { formatNumber, formatPublishedDate, pluralize } from "../../lib/format";

function DocumentSourceCard({ source }: { source: RagSource }) {
  const metaParts = [
    source.sectionTitle,
    source.pageNumber ? `Page ${formatNumber(source.pageNumber)}` : null,
    source.subject,
  ].filter((part): part is string => Boolean(part));

  return (
    <li id={`source-${source.id}`} className="source-card card flex min-w-0 scroll-mt-6 flex-col gap-2 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="citation-chip citation-chip--static" aria-hidden="true">
          {source.id}
        </span>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-semibold leading-snug text-ink">{source.title}</p>
          {metaParts.length > 0 ? <p className="mt-0.5 line-clamp-2 text-xs text-muted">{metaParts.join(" · ")}</p> : null}
        </div>
        <BookOpen size={15} className="mt-0.5 shrink-0 text-teal" aria-hidden="true" />
      </div>
      {source.snippet ? (
        <p className="line-clamp-3 border-l-2 border-line-strong pl-2.5 text-xs leading-relaxed text-muted">
          {source.snippet}
        </p>
      ) : null}
      <span className="sr-only">
        Course material {source.id}
        {source.cited ? ", cited in the answer" : ""}.
      </span>
    </li>
  );
}

function WebSourceCard({ source }: { source: WebSource }) {
  const safeUrl = /^https?:\/\//i.test(source.url) ? source.url : null;
  const published = formatPublishedDate(source.publishedDate);

  return (
    <li
      id={`source-${source.id}`}
      className="source-card card flex min-w-0 scroll-mt-6 flex-col gap-2 p-3.5"
      data-kind="web"
    >
      <div className="flex items-start gap-2.5">
        <span className="citation-chip citation-chip--static" data-kind="web" aria-hidden="true">
          {source.id}
        </span>
        <div className="min-w-0 flex-1">
          {safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="group inline-flex items-start gap-1 text-sm font-semibold leading-snug text-ink transition-colors duration-150 hover:text-teal"
            >
              <span className="line-clamp-2">{source.title}</span>
              <ExternalLink size={13} className="mt-0.5 shrink-0 text-muted group-hover:text-teal" aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <p className="line-clamp-2 text-sm font-semibold leading-snug text-ink">{source.title}</p>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
            <Globe size={12} aria-hidden="true" />
            <span className="break-all" translate="no">
              {source.domain}
            </span>
            {published ? (
              <>
                <span aria-hidden="true">·</span>
                <time dateTime={source.publishedDate ?? undefined}>{published}</time>
              </>
            ) : null}
          </p>
        </div>
      </div>
      {source.snippet ? (
        <p className="line-clamp-3 border-l-2 border-amber/40 pl-2.5 text-xs leading-relaxed text-muted">
          {source.snippet}
        </p>
      ) : null}
      <span className="sr-only">
        Web source {source.id}
        {source.cited ? ", cited in the answer" : ""}.
      </span>
    </li>
  );
}

/** Structured source list: course passages (S#) and real web results (W#) with genuine metadata. */
export function CitationSources({ sources }: { sources: Source[] }) {
  const headingId = useId();
  if (sources.length === 0) return null;
  const docs = sources.filter((source) => source.type === "document");
  const webs = sources.filter((source) => source.type === "web");
  const summary = [
    docs.length > 0 ? pluralize(docs.length, "course passage") : null,
    webs.length > 0 ? pluralize(webs.length, "web result") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section aria-labelledby={headingId} className="mt-5">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="eyebrow text-ink-soft">
          Sources
        </h3>
        <p className="text-xs tabular-nums text-muted">{summary}</p>
      </div>
      <ol className="grid gap-2.5 sm:grid-cols-2">
        {sources.map((source) =>
          source.type === "document" ? (
            <DocumentSourceCard key={source.id} source={source} />
          ) : (
            <WebSourceCard key={source.id} source={source} />
          ),
        )}
      </ol>
    </section>
  );
}
