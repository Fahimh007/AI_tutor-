import {
  isValidElement,
  memo,
  useMemo,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { Source } from "@ai-tutor/shared";
import { linkifyCitations } from "../../lib/citations";
import { rehypeCodeHighlight } from "../../lib/rehypeCodeHighlight";
import { CopyButton } from "./CopyButton";

const REMARK_PLUGINS = [remarkGfm, remarkMath];

function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return "";
}

function CodeBlock({
  children,
  node: _node,
  ...rest
}: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
  const codeElement = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
  const language = /language-([\w+#.-]+)/.exec(codeElement?.props.className ?? "")?.[1];
  const text = nodeText(codeElement?.props.children).replace(/\n$/, "");

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface-2">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1">
        <span className="font-mono text-2xs uppercase tracking-[0.08em] text-muted" translate="no">
          {language ?? "code"}
        </span>
        <CopyButton text={text} ariaLabel="Copy code" compact />
      </div>
      <pre {...rest} className="scroll-slim m-0 overflow-x-auto bg-transparent p-4 text-[0.82rem] leading-[1.65]">
        {children}
      </pre>
    </div>
  );
}

interface MarkdownContentProps {
  content: string;
  sources: Source[];
  /** Shows a blinking caret after the last block while the answer is still streaming. */
  streaming?: boolean;
}

/**
 * Renders tutor answers: GitHub-flavoured Markdown, LaTeX math (KaTeX), highlighted code with
 * copy buttons, and inline citation chips for `[S1]` / `[W1]` markers.
 * Raw HTML is never rendered (react-markdown escapes it), so model output cannot inject markup.
 */
export const MarkdownContent = memo(function MarkdownContent({ content, sources, streaming = false }: MarkdownContentProps) {
  const sourceById = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);
  const rendered = useMemo(() => linkifyCitations(content, new Set(sourceById.keys())), [content, sourceById]);

  const components = useMemo<Components>(
    () => ({
      pre: CodeBlock,
      a: ({ href, children, node: _node, ...props }) => {
        if (href && href.startsWith("#cite-")) {
          const id = href.slice("#cite-".length);
          const source = sourceById.get(id);
          if (source) {
            const kind = source.type === "web" ? "web" : "document";
            const label =
              source.type === "web"
                ? `${source.title} — ${source.domain}`
                : [source.title, source.sectionTitle, source.pageNumber ? `page ${source.pageNumber}` : null]
                    .filter(Boolean)
                    .join(", ");
            return (
              <a
                href={`#source-${id}`}
                className="citation-chip"
                data-kind={kind}
                title={label}
                aria-label={`Citation ${id}: ${source.title}`}
              >
                {id}
              </a>
            );
          }
          return <span>{children}</span>;
        }
        return (
          <a href={href} {...props} target="_blank" rel="noopener noreferrer nofollow">
            {children}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        );
      },
    }),
    [sourceById],
  );

  return (
    <div className={`prose-study${streaming ? " answer-caret" : ""}`}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={[rehypeCodeHighlight, [rehypeKatex, { throwOnError: false, strict: "ignore", output: "html" }]]}
        components={components}
        skipHtml
      >
        {rendered}
      </ReactMarkdown>
    </div>
  );
});
