// Code in the Markdown VS Code renders (hovers, tooltips): fenced blocks, which it colours with the
// language's own grammar and the user's theme, and code inside a sentence, which it leaves grey unless the
// Markdown says otherwise. vscode-free.
import type { Frame } from "./frame";
import type { Token, TokenKind } from "./grammar";

/** `code` as a fenced block of `language`, with a fence longer than any run of backticks in it. */
export function codeBlock(code: string, language: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${code}\n${fence}`;
}

/** A frame as a code block, the span underlined as the command line does. */
export function frameMarkdown(frame: Frame): string {
  const row = frame.lines[frame.mark.line] ?? "";
  // Tabs keep their width, so the marks stand under what they mark.
  const pad = row.slice(0, frame.mark.from).replace(/[^\t]/g, " ");
  const marks = "‾".repeat(Math.max(1, frame.mark.to - frame.mark.from));
  const lines = [...frame.lines];
  lines.splice(frame.mark.line + 1, 0, `${pad}${marks}`);
  return codeBlock(lines.join("\n"), frame.language);
}

/**
 * The theme colour of each kind, for Markdown and the panels: neither can ask for the theme's token colours,
 * so these are the closest colours every theme defines (the debug console's values, the symbol icons).
 */
export const TOKEN_COLORS: Readonly<Partial<Record<TokenKind, string>>> = {
  comment: "descriptionForeground",
  string: "debugTokenExpression-string",
  number: "debugTokenExpression-number",
  constant: "debugTokenExpression-boolean",
  keyword: "debugTokenExpression-name",
  function: "symbolIcon-functionForeground",
  type: "symbolIcon-classForeground",
  variable: "symbolIcon-variableForeground",
  key: "debugTokenExpression-boolean",
};

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"'`*_[\]()#\\|~$!:]/g, (char) => `&#${char.charCodeAt(0)};`);

/** Code inside a sentence, coloured: HTML for a MarkdownString with `supportHtml`. */
export function inlineCode(tokens: readonly Token[]): string {
  const body = tokens
    .map(({ kind, text }) => {
      const color = TOKEN_COLORS[kind];
      return color
        ? `<span style="color:var(--vscode-${color});">${escapeHtml(text)}</span>`
        : escapeHtml(text);
    })
    .join("");
  return `<code>${body}</code>`;
}

/** A message's text and the code it quotes: `` `x` ``, `"x"` and `'x'`, in order. */
export function messageParts(message: string): { readonly code: boolean; readonly text: string }[] {
  const out: { code: boolean; text: string }[] = [];
  let at = 0;
  // A quote inside a word is an apostrophe (`doesn't`), not the start of a value.
  for (const match of message.matchAll(/`([^`\n]+)`|(?<![\w])"([^"\n]+)"|(?<![\w])'([^'\n]+)'(?!\w)/g)) {
    if (match.index > at) out.push({ code: false, text: message.slice(at, match.index) });
    out.push({ code: true, text: match[1] ?? match[2] ?? match[3] ?? "" });
    at = match.index + match[0].length;
  }
  if (at < message.length) out.push({ code: false, text: message.slice(at) });
  return out;
}

/** A diagnostic's message with the code it quotes in `language`'s colours. */
export function messageMarkdown(message: string, tokensOf: (code: string) => readonly Token[]): string {
  return messageParts(message)
    .map(({ code, text }) =>
      code ? inlineCode(tokensOf(text)) : escapeHtml(text).replaceAll("\n", "<br>\n"),
    )
    .join("");
}
