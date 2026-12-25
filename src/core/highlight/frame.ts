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

/**
 * The keys of a platform's block that hold a query, and its language: the regions the Tide YAML grammar
 * embeds (syntaxes/tide.tmLanguage.json; a test compares the two). Elastic's is `elasticLanguage`'s.
 */
const QUERY_KEYS: Readonly<Record<string, readonly [language: QueryLanguage, ...keys: string[]]>> = {
  sentinel: ["kql", "query"],
  microsoft_defender: ["kql", "query"],
  splunk: ["spl", "query", "search"],
  crowdstrike: ["cql", "query"],
  sentinel_one: ["s1ql", "query"],
  carbon_black_cloud: ["lucene", "query"],
  graylog: ["lucene", "query"],
  sysdig: ["falco", "condition"],
  bitdefender: ["yara", "signature"],
  exabeam: ["exabeam", "query"],
  google_secops: ["yaral", "setup", "events", "outcome", "condition", "export"],
  datadog: ["datadog", "query"],
};

/** Names opentide and Markdown pages use for a language, where they are not its VS Code id. */
const ALIASES: Readonly<Record<string, string>> = {
  kusto: "kql",
  yml: "yaml",
  "es|ql": "esql",
  "kibana kql": "kuery",
  "yara-l": "yaral",
  "yara-l 2.0": "yaral",
};

/** The VS Code language id of a language's name: `ES|QL` is `esql`. */
export function languageId(name: string): string {
  const lower = name.trim().toLowerCase();
  return ALIASES[lower] ?? lower;
}

/** The language a platform's queries are in; undefined for a platform with several (Elastic) or none. */
export function languageOfPlatform(platform: string): QueryLanguage | undefined {
  return QUERY_KEYS[platform]?.[0];
}

/** The language `code` belongs to: `kql_parse_error` is about KQL. */
export function languageOfCode(code: string | undefined): QueryLanguage | undefined {
  const prefix = code?.split("_")[0];
  return isQueryLanguage(prefix) ? prefix : undefined;
}

const indentOf = (text: string): number => text.length - text.trimStart().length;
const KEY = /^\s*(?:- +)*([\w.-]+)\s*:(.*)$/;

/** The keys a line sits under, the nearest first, their lines, and whether the nearest opens a block scalar. */
function parents(lines: LineSource, line0: number): { keys: string[]; at: number[]; block: boolean } {
  const keys: string[] = [];
  const at: number[] = [];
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
    at.push(line);
    limit = indentOf(text);
  }
  return { keys, at, block };
}

/** The value of `name` in the mapping `line0` opens. */
function valueIn(lines: LineSource, line0: number, name: string): string | undefined {
  const outer = indentOf(lines.lineText(line0));
  let inner: number | undefined;
  for (let line = line0 + 1; line < lines.lineCount; line += 1) {
    const text = lines.lineText(line);
    if (!text.trim()) continue;
    const indent = indentOf(text);
    if (indent <= outer) return undefined;
    inner ??= indent;
    const key = indent === inner ? KEY.exec(text) : null;
    if (key?.[1] === name) return key[2]?.replace(/\s#.*$/, "").trim();
  }
  return undefined;
}

/** Elastic's query is in the language its rule's `type` says, or `language` for the types with a choice. */
function elasticLanguage(lines: LineSource, block: number): QueryLanguage {
  const type = valueIn(lines, block, "type");
  if (type === "esql" || type === "eql") return type;
  return valueIn(lines, block, "language") === "lucene" ? "lucene" : "kuery";
}

/**
 * What a line of an object file is written in, as a language id for a code block: the query language inside a
 * query, else `yaml`. `code` is the problem's, whose prefix says the language where the platform has several.
 */
export function languageAt(lines: LineSource, line0: number, code?: string): string {
  const own = languageOfCode(code);
  const { keys, at, block } = parents(lines, line0);
  if (own && (block || keys.length === 0)) return own;
  const top = keys.lastIndexOf("configurations");
  if (!block || top < 1) return "yaml";
  const platform = keys[top - 1] ?? "";
  if (platform === "elastic") return keys[0] === "query" ? elasticLanguage(lines, at[top - 1] ?? 0) : "yaml";
  const [language, ...names] = QUERY_KEYS[platform] ?? [];
  return language && names.includes(keys[0] ?? "") ? language : "yaml";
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
