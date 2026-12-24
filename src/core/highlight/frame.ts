// The lines a problem is about, as the command line's frames show them: the line before, the lines of the
// span and what they are written in, so every surface can draw them in that language's colours. vscode-free.
import type { LineSource, Range0 } from "../positions";

/** The query languages, by VS Code language id, and the prefix opentide gives their diagnostic codes. */
export const QUERY_LANGUAGES = [
  "cql",
  "datadog",
  "eql",
  "esql",
  "exabeam",
  "falco",
  "kql",
  "kuery",
  "lucene",
  "s1ql",
  "sigma",
  "spl",
  "yara",
  "yaral",
] as const;

export type QueryLanguage = (typeof QUERY_LANGUAGES)[number];

const isQueryLanguage = (value: string | undefined): value is QueryLanguage =>
  (QUERY_LANGUAGES as readonly string[]).includes(value ?? "");

/** The language a platform's queries are in, where it has one (Elastic's rule says which of four). */
const PLATFORM_LANGUAGE: Readonly<Record<string, QueryLanguage>> = {
  sentinel: "kql",
  microsoft_defender: "kql",
  splunk: "spl",
  crowdstrike: "cql",
  sentinel_one: "s1ql",
  carbon_black_cloud: "lucene",
  graylog: "lucene",
  sysdig: "falco",
  bitdefender: "yara",
  exabeam: "exabeam",
  google_secops: "yaral",
  datadog: "datadog",
};

/** The language `code` belongs to: `kql_parse_error` is about KQL. */
export function languageOfCode(code: string | undefined): QueryLanguage | undefined {
  const prefix = code?.split("_")[0];
  return isQueryLanguage(prefix) ? prefix : undefined;
}

const indentOf = (text: string): number => text.length - text.trimStart().length;
const KEY = /^\s*(?:- +)*([\w.-]+)\s*:(.*)$/;

/** The keys a line sits under, the nearest first, and whether the nearest opens a block scalar. */
function parents(lines: LineSource, line0: number): { keys: string[]; block: boolean } {
  const keys: string[] = [];
  let block = false;
  let from = line0;
  while (from > 0 && lines.lineText(from).trim() === "") from -= 1;
  let limit = indentOf(lines.lineText(from));
  for (let line = from - 1; line >= 0 && limit > 0; line -= 1) {
    const text = lines.lineText(line);
    if (!text.trim() || indentOf(text) >= limit) continue;
    const key = KEY.exec(text);
    // Less indented and not a key: a line of the same block scalar (a query's own indentation).
    if (!key) continue;
    if (keys.length === 0) block = /^\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(key[2] ?? "");
    keys.push(key[1] ?? "");
    limit = indentOf(text);
  }
  return { keys, block };
}

/**
 * What a line of an object file is written in, as a language id for a code block: the query language inside a
 * query, else `yaml`. `code` is the problem's, whose prefix says the language where the platform has several.
 */
export function languageAt(lines: LineSource, line0: number, code?: string): string {
  const own = languageOfCode(code);
  const { keys, block } = parents(lines, line0);
  if (own && (block || keys.length === 0)) return own;
  if (!block || !/^(?:query|search|filter|condition|rule|content)s?$/.test(keys[0] ?? "")) return "yaml";
  const at = keys.lastIndexOf("configurations");
  return PLATFORM_LANGUAGE[(at > 0 ? keys[at - 1] : undefined) ?? ""] ?? "yaml";
}

export interface Frame {
  /** A VS Code language id. */
  readonly language: string;
  /** 1-based line of `lines[0]`. */
  readonly start: number;
  readonly lines: readonly string[];
  /** The span on `lines`: 0-based line in the frame, UTF-16 offsets. */
  readonly mark: { readonly line: number; readonly from: number; readonly to: number };
}

/** The longest line a frame shows, and how much of it stays before the span. */
const MAX_WIDTH = 120;
const LEAD = 40;

/**
 * The frame of a 0-based range: at most one line before it and the first line of it, without the
 * indentation they share. A line of another language (the `query: |` above a query) is left out.
 */
export function frameOf(lines: LineSource, range: Range0, code?: string): Frame | undefined {
  const line = range.start.line;
  if (line < 0 || line >= lines.lineCount) return undefined;
  const text = lines.lineText(line);
  if (!text.trim()) return undefined;
  const language = languageAt(lines, line, code);
  const before = line > 0 ? lines.lineText(line - 1) : "";
  const withBefore = before.trim() !== "" && languageAt(lines, line - 1, code) === language;
  const shown = withBefore ? [before, text] : [text];
  const indent = Math.min(...shown.map(indentOf));
  const end = range.end.line === line ? range.end.character : text.trimEnd().length;
  let from = Math.max(0, range.start.character - indent);
  let to = Math.max(from + 1, end - indent);
  const cut = shown.map((row) => row.slice(indent).trimEnd());
  const last = cut.length - 1;
  let row = cut[last] ?? "";
  if (row.length > MAX_WIDTH) {
    const skip = from > MAX_WIDTH - LEAD ? from - LEAD : 0;
    row = `${skip ? "…" : ""}${row.slice(skip, skip + MAX_WIDTH)}${skip + MAX_WIDTH < row.length ? "…" : ""}`;
    from = from - skip + (skip ? 1 : 0);
    to = Math.min(row.length, to - skip + (skip ? 1 : 0));
  }
  cut[last] = row;
  if (withBefore && (cut[0]?.length ?? 0) > MAX_WIDTH) cut[0] = `${cut[0]?.slice(0, MAX_WIDTH)}…`;
  return {
    language,
    start: line + 1 - last,
    lines: cut,
    mark: { line: last, from: Math.min(from, row.length), to: Math.min(to, Math.max(row.length, from + 1)) },
  };
}
