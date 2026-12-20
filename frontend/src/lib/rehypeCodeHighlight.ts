/**
 * Small rehype plugin that syntax-highlights fenced code blocks with a curated language subset.
 *
 * Why not `rehype-highlight`? It statically imports lowlight's full "common" grammar set, which
 * pulls ~35 extra languages into the chat bundle. This plugin calls lowlight directly with only
 * the languages listed in `HIGHLIGHT_LANGUAGES`, and silently leaves unknown languages as plain text.
 */
import type { Element, ElementContent, Root } from "hast";
import { createLowlight } from "lowlight";
import { HIGHLIGHT_ALIASES, HIGHLIGHT_LANGUAGES } from "./highlight";

const lowlight = createLowlight(HIGHLIGHT_LANGUAGES);
lowlight.registerAlias(HIGHLIGHT_ALIASES);

function textContent(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if ("children" in node) return node.children.map(textContent).join("");
  return "";
}

function classNames(code: Element): string[] {
  const value: unknown = code.properties?.className;
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  return [];
}

function languageOf(code: Element): string | null {
  for (const className of classNames(code)) {
    const match = /^language-(.+)$/.exec(className);
    if (match) return match[1].toLowerCase();
  }
  return null;
}

function highlightCode(code: Element): void {
  const language = languageOf(code);
  if (!language || !lowlight.registered(language)) return;
  const value = textContent(code);
  if (!value.trim()) return;
  try {
    const result = lowlight.highlight(language, value);
    const existing = classNames(code).filter((name) => name !== "hljs" && !name.startsWith("language-"));
    const languageClass = classNames(code).find((name) => name.startsWith("language-"));
    code.properties = {
      ...code.properties,
      className: ["hljs", ...(languageClass ? [languageClass] : []), ...existing],
    };
    code.children = result.children as ElementContent[];
  } catch {
    // Leave the block as plain, escaped text if highlighting fails for any reason.
  }
}

function walk(node: Root | Element): void {
  if (!("children" in node) || !Array.isArray(node.children)) return;
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (child.tagName === "pre") {
      const code = child.children.find(
        (grandchild): grandchild is Element => grandchild.type === "element" && grandchild.tagName === "code",
      );
      if (code) highlightCode(code);
      continue;
    }
    walk(child);
  }
}

/** rehype plugin entry point (no options). */
export function rehypeCodeHighlight() {
  return (tree: Root): void => {
    walk(tree);
  };
}
