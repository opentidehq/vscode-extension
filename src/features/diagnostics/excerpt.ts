// The code a problem is about, in colour, where VS Code's own message cannot show any (a diagnostic's message
// is plain text): the corrected line in the hover, and the problem at the top of its explanation. vscode-free.
import { type Frame, frameOf } from "../../core/highlight/frame";
import type { Highlighter } from "../../core/highlight/highlighter";
import { frameHtml, highlightFences, messageHtml } from "../../core/highlight/html";
import { frameMarkdown, messageParts } from "../../core/highlight/markdown";
import { cliRange, type LineSource, type Range0 } from "../../core/positions";
import { type Finding, isObject, type Severity } from "./findings";

/**
 * What a problem's message proposes for the text it marks: `` unknown table `SecurityEvnt`; did you mean
 * `SecurityEvent`? ``. Undefined when the message does not name that text: the proposal is for something else.
 */
export function suggestedText(message: string, marked: string): string | undefined {
  const meant = /\bdid you mean ([`'"])([^`'"\n]+)\1/i.exec(message)?.[2];
  const [, open = "", bare = "", close = ""] = /^(["'`]?)(.*?)(\1)$/s.exec(marked) ?? [];
  if (!meant || !bare || meant === bare) return undefined;
  const names = messageParts(message).some(({ code, text }) => code && text === bare);
  return names ? `${open}${meant}${close}` : undefined;
}

/** The name the language server proposes with a problem, in the diagnostic's data. Not a next step in words. */
export function serverSuggestion(diagnostic: object): string | undefined {
  const data: unknown = "data" in diagnostic ? diagnostic.data : undefined;
  const suggestion = isObject(data) ? data.suggestion : undefined;
  return typeof suggestion === "string" && /^[^\s`]+$/.test(suggestion) ? suggestion : undefined;
}

/**
 * Where a server's suggestion goes: the first name of the marked text that the message quotes. The mark can be
 * wider than the name, as `projct Timestamp` is for "unknown tabular operator 'projct'".
 */
function namedPart(message: string, marked: string): { at: number; text: string } | undefined {
  for (const { code, text } of messageParts(message)) {
    if (!code || !text) continue;
    for (let at = marked.indexOf(text); at >= 0; at = marked.indexOf(text, at + 1)) {
      const around = `${marked[at - 1] ?? ""}${marked[at + text.length] ?? ""}`;
      if (!/\w/.test(around)) return { at, text };
    }
  }
  return undefined;
}

/** `lines` with the text of `range`, on one line, replaced. */
function withText(lines: LineSource, range: Range0, text: string): LineSource {
  const at = range.start.line;
  const row = lines.lineText(at);
  const next = row.slice(0, range.start.character) + text + row.slice(range.end.character);
  return { lineCount: lines.lineCount, lineText: (line) => (line === at ? next : lines.lineText(line)) };
}

export interface Correction {
  readonly range: Range0;
  readonly text: string;
}

/** The one-line change a problem comes with: its fix's only edit, else what its message or the server proposes. */
export function correctionOf(
  lines: LineSource,
  problem: { readonly message: string; readonly range: Range0 },
  finding?: Finding,
  suggestion?: string,
): Correction | undefined {
  const edits = finding?.fix?.edits ?? [];
  const [edit] = edits;
  if (edits.length === 1 && edit) {
    const range = cliRange(lines, edit);
    const oneLine = range.start.line === range.end.line && !edit.replacement.includes("\n");
    return oneLine && edit.replacement ? { range, text: edit.replacement } : undefined;
  }
  const { start, end } = problem.range;
  if (edits.length > 1 || start.line !== end.line || start.line >= lines.lineCount) return undefined;
  const marked = lines.lineText(start.line).slice(start.character, end.character);
  const text = suggestedText(problem.message, marked);
  if (text) return { range: problem.range, text };
  const named = suggestion ? namedPart(problem.message, marked) : undefined;
  if (!suggestion || !named || named.text === suggestion) return undefined;
  const from = { line: start.line, character: start.character + named.at };
  const to = { line: start.line, character: from.character + named.text.length };
  return { range: { start: from, end: to }, text: suggestion };
}

/** The corrected line, with the new text underlined. */
export function correctionMarkdown(
  lines: LineSource,
  correction: Correction,
  code: string | undefined,
): string | undefined {
  const { start } = correction.range;
  const end = { line: start.line, character: start.character + correction.text.length };
  const frame = frameOf(withText(lines, correction.range, correction.text), { start, end }, code);
  return frame ? `Corrected:\n\n${frameMarkdown(frame)}` : undefined;
}

/** The problem an explanation was opened from. Plain JSON: it travels as a command's argument. */
export interface ExplainedProblem {
  readonly uri: string;
  readonly message: string;
  readonly severity: Severity;
  readonly range: Range0;
}

const isPosition = (value: unknown): boolean => {
  const at = value as { line?: unknown; character?: unknown } | null | undefined;
  return Number.isInteger(at?.line) && Number.isInteger(at?.character);
};

export function isExplainedProblem(value: unknown): value is ExplainedProblem {
  const problem = value as Partial<Record<keyof ExplainedProblem, unknown>> | null | undefined;
  const range = problem?.range as { start?: unknown; end?: unknown } | undefined;
  return (
    typeof problem?.uri === "string" &&
    typeof problem.message === "string" &&
    ["error", "warning", "info", "hint"].includes(String(problem.severity)) &&
    isPosition(range?.start) &&
    isPosition(range?.end)
  );
}

/**
 * The explanation as the Markdown preview shows it: the problem it was opened from first (its line, its
 * message), then the page, every query and YAML example in colour.
 */
export function explanationPage(
  page: string,
  highlighter: Highlighter,
  problem?: { readonly file: string; readonly frame: Frame; readonly at: ExplainedProblem },
): string {
  const body = highlightFences(page, highlighter);
  if (!problem) return body;
  const { frame, at, file } = problem;
  const severity = at.severity === "hint" ? "info" : at.severity;
  const here = [
    `<p><strong>${file}</strong>, line ${at.range.start.line + 1}</p>`,
    frameHtml(frame, highlighter, severity),
    `<p>${messageHtml(at.message, highlighter, frame.language)}</p>`,
    "---",
  ].join("\n\n");
  const title = /^# .*\n+/.exec(page)?.[0] ?? "";
  return `${title}${here}\n\n${body.slice(title.length)}`;
}
