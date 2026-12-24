// Highlighted code as HTML, for the Markdown preview: it colours fenced blocks with highlight.js, which knows
// none of the query languages, and styles the classes highlight.js writes. vscode-free.
import { type Frame, languageId } from "./frame";
import type { Token, TokenKind } from "./grammar";
import type { Highlighter } from "./highlighter";
import { codeBlock, messageParts } from "./markdown";

/** highlight.js's class for each kind; the preview's style sheet follows the theme. */
const CLASSES: Readonly<Partial<Record<TokenKind, string>>> = {
  comment: "hljs-comment",
  string: "hljs-string",
  number: "hljs-number",
  constant: "hljs-literal",
  keyword: "hljs-keyword",
  function: "hljs-built_in",
  type: "hljs-type",
  variable: "hljs-attr",
  key: "hljs-attr",
};

const escape = (text: string): string => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

const spans = (tokens: readonly Token[]): string =>
  tokens
    .map(({ kind, text }) => {
      const name = CLASSES[kind];
      return name ? `<span class="${name}">${escape(text)}</span>` : escape(text);
    })
    .join("");

/** A code block as the preview renders one. */
export function preHtml(tokens: readonly Token[]): string {
  return `<pre class="hljs"><code><div>${spans(tokens)}</div></code></pre>`;
}

/** `tokens` in three: before, inside and after the UTF-16 offsets `from` and `to` of their joined text. */
function around(tokens: readonly Token[], from: number, to: number): [Token[], Token[], Token[]] {
  const parts: [Token[], Token[], Token[]] = [[], [], []];
  let at = 0;
  for (const { kind, text } of tokens) {
    const cuts = [0, from - at, to - at, text.length].map((cut) => Math.min(text.length, Math.max(0, cut)));
    for (const part of [0, 1, 2] as const) {
      const piece = text.slice(cuts[part], cuts[part + 1]);
      if (piece) parts[part].push({ kind, text: piece });
    }
    at += text.length;
  }
  return parts;
}

/** The lines a problem is about, highlighted, with the problem's span underlined as in the editor. */
export function frameHtml(
  frame: Frame,
  highlighter: Highlighter,
  severity: "error" | "warning" | "info",
): string {
  const offset = frame.lines.slice(0, frame.mark.line).reduce((sum, line) => sum + line.length + 1, 0);
  const tokens = highlighter.tokens(frame.lines.join("\n"), frame.language);
  const [before, marked, after] = around(tokens, offset + frame.mark.from, offset + frame.mark.to);
  const color = `var(--vscode-editor${severity[0]?.toUpperCase()}${severity.slice(1)}-foreground)`;
  const wave = `<span style="text-decoration:underline wavy ${color};text-underline-offset:3px">${spans(marked)}</span>`;
  return `<pre class="hljs"><code><div>${spans(before)}${wave}${spans(after)}</div></code></pre>`;
}

/** A diagnostic's message for the preview, the code it quotes in `language`'s colours. */
export function messageHtml(message: string, highlighter: Highlighter, language: string): string {
  return messageParts(message)
    .map(({ code, text }) =>
      code
        ? `<code>${spans(highlighter.tokens(text, language))}</code>`
        : escape(text).replaceAll("\n", "<br>"),
    )
    .join("");
}

/** Whether every line is a command to type, which a page may fence as `text`. */
const isCommands = (code: string): boolean =>
  code.split("\n").every((line) => /^(?:$|#|opentide |opentide$|pip |uv )/.test(line)) && /\S/.test(code);

/**
 * The page with its queries and YAML in colour: each fenced block of a language the extension has a grammar
 * for becomes the HTML of its highlighted code. Commands fenced as `text` become `shell`; the rest stays as
 * it is, for the preview's own colours.
 */
export function highlightFences(markdown: string, highlighter: Highlighter): string {
  return markdown.replace(
    /^(`{3,})([^\s`]*)[^\n`]*\n([\s\S]*?)\n\1[ \t]*$/gm,
    (whole, _fence: string, info: string, code: string) => {
      const language = languageId(info);
      if (language && highlighter.knows(language)) return preHtml(highlighter.tokens(code, language));
      return (info === "text" || info === "") && isCommands(code) ? codeBlock(code, "shell") : whole;
    },
  );
}
