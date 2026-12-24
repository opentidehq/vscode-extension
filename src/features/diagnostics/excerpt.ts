// The code a problem is about, in colour, where VS Code's own message cannot show any (a diagnostic's message
// is plain text): the corrected line in the hover, and the problem at the top of its explanation. vscode-free.
import { type Frame, frameOf } from "../../core/highlight/frame";
import type { Highlighter } from "../../core/highlight/highlighter";
import { frameHtml, highlightFences, messageHtml } from "../../core/highlight/html";
import { frameMarkdown, messageParts } from "../../core/highlight/markdown";
import { cliRange, type LineSource, type Range0 } from "../../core/positions";
import type { Finding, Severity } from "./findings";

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

/** The one-line change a problem comes with: its fix's only edit, else what its message proposes. */
export function correctionOf(
  lines: LineSource,
  problem: { readonly message: string; readonly range: Range0 },
  finding?: Finding,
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
  const text = suggestedText(
    problem.message,
    lines.lineText(start.line).slice(start.character, end.character),
  );
  return text ? { range: problem.range, text } : undefined;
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
