// Highlighted code in the panels: a query, and the code a message quotes. The tokens come from the host
// (src/core/highlight/excerpts.ts); kit.css gives each kind its colour. vscode-free, DOM-free.
import type { CodeTokens } from "../../highlight/excerpts";
import { messageParts } from "../../highlight/markdown";
import { cx, type VChild, type VNode, v } from "./vnode";

/** `text` in spans of its tokens' kinds; the text itself when the host sent no tokens for it. */
export function codeSpans(text: string, code: CodeTokens): VChild[] {
  const tokens = Object.hasOwn(code, text) ? code[text] : undefined;
  if (!tokens) return [text];
  return tokens.map((token) =>
    token.kind === "text" || !token.text.trim()
      ? token.text
      : v("span", { class: `tok-${token.kind}`, text: token.text }),
  );
}

/** A query or an excerpt, on lines of its own. */
export function codeText(text: string, code: CodeTokens, extraClass?: string): VNode {
  return v("pre", { class: cx("ot-code", extraClass) }, codeSpans(text, code));
}

/** A message, the code it quotes in that code's colours. */
export function messageText(message: string, code: CodeTokens): VChild[] {
  return messageParts(message).map((part) =>
    part.code ? v("code", { class: "ot-inline-code" }, codeSpans(part.text, code)) : part.text,
  );
}
