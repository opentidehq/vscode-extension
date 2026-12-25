// YAML in tokens, a line at a time, for an excerpt of a Tide file: keys, strings, numbers, booleans,
// comments and the queries inside. An excerpt starts anywhere, so this keeps no state but the block scalar
// it is inside. vscode-free.
import { joinTokens, type Token, type TokenKind } from "./grammar";

const KEY = /^(\s*(?:- +)*)("[^"]*"|'[^']*'|[^\s#:'"[{][^:#]*?)(\s*:)(?=\s|$)/;
const LIST = /^(\s*(?:- +)+|\s*-(?=\s*$))/;
const COMMENT = /(?:^|\s)#.*$/;

function scalarKind(value: string): TokenKind {
  if (/^[|>][+-]?\d*$/.test(value)) return "operator";
  if (/^(?:true|false|null|~|yes|no|on|off)$/i.test(value)) return "constant";
  if (/^[+-]?(?:\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?|0x[0-9a-f]+)$/i.test(value)) return "number";
  return "string";
}

function scalar(rest: string): Token[] {
  const quoted = /^(\s*)("(?:\\.|[^"\\])*"|'(?:''|[^'])*')(.*)$/.exec(rest);
  if (quoted)
    return [
      { kind: "text", text: quoted[1] ?? "" },
      { kind: "string", text: quoted[2] ?? "" },
      ...comment(quoted[3] ?? "", "text"),
    ];
  return comment(rest, "scalar");
}

/** `rest` with a trailing comment split off; what is before it is a scalar or plain text. */
function comment(rest: string, before: "scalar" | "text"): Token[] {
  const at = COMMENT.exec(rest);
  const value = at ? rest.slice(0, at.index) : rest;
  const trimmed = value.trim();
  const lead = value.slice(0, value.length - value.trimStart().length);
  const trail = value.slice(lead.length + trimmed.length);
  return [
    { kind: "text", text: lead },
    { kind: before === "scalar" && trimmed ? scalarKind(trimmed) : "text", text: trimmed },
    { kind: "text", text: trail },
    ...(at ? [{ kind: "comment" as const, text: rest.slice(at.index) }] : []),
  ];
}

/** The tokens of a block scalar's text, which starts on 0-based line `line0`; undefined for plain text. */
export type Embedded = (text: string, line0: number) => readonly Token[] | undefined;

export function tokenizeYaml(code: string, embedded?: Embedded): Token[] {
  const tokens: Token[] = [];
  /** The indent of the key whose block scalar (`query: |`) the lines below it belong to. */
  let block: number | undefined;
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (i > 0) tokens.push({ kind: "text", text: "\n" });
    const indent = line.length - line.trimStart().length;
    if (block !== undefined && (line.trim() === "" || indent > block)) {
      let end = i + 1;
      while (end < lines.length) {
        const next = lines[end] ?? "";
        if (next.trim() !== "" && next.length - next.trimStart().length <= block) break;
        end += 1;
      }
      const text = lines.slice(i, end).join("\n");
      tokens.push(...(embedded?.(text, i) ?? [{ kind: "string" as const, text }]));
      block = undefined;
      i = end - 1;
      continue;
    }
    block = undefined;
    // KEY rereads a line it does not match from every space of it, so only a line with a key's colon gets there.
    const key = /:(?:\s|$)/.test(line) ? KEY.exec(line) : null;
    if (key) {
      const rest = line.slice(key[0].length);
      if (/^\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(rest)) block = indent;
      tokens.push(
        { kind: "text", text: key[1] ?? "" },
        { kind: "key", text: key[2] ?? "" },
        { kind: "text", text: key[3] ?? "" },
        ...scalar(rest),
      );
      continue;
    }
    const list = LIST.exec(line);
    tokens.push({ kind: "text", text: list?.[0] ?? "" }, ...scalar(line.slice(list?.[0].length ?? 0)));
  }
  return joinTokens(tokens);
}
