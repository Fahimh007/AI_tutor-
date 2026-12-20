/**
 * Syntax-highlighting language subset for rehype-highlight.
 * Registering only the languages tutors realistically emit keeps the chat bundle small,
 * compared with highlight.js's full "common" set.
 */
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import latex from "highlight.js/lib/languages/latex";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

export const HIGHLIGHT_LANGUAGES = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  go,
  java,
  javascript,
  json,
  latex,
  markdown,
  python,
  r,
  rust,
  sql,
  typescript,
  xml,
  yaml,
};

/** Extra aliases mapped to registered languages (fence info strings like `js`, `ts`, `py`, `html`). */
export const HIGHLIGHT_ALIASES = {
  javascript: ["js", "jsx", "mjs", "cjs"],
  typescript: ["ts", "tsx"],
  python: ["py", "python3"],
  bash: ["sh", "shell", "zsh", "console"],
  xml: ["html", "htm", "svg", "xhtml"],
  markdown: ["md"],
  yaml: ["yml"],
  cpp: ["c++", "cc", "hpp"],
  csharp: ["cs", "c#"],
  latex: ["tex"],
  json: ["jsonc"],
  sql: ["postgres", "postgresql", "mysql", "sqlite"],
};
