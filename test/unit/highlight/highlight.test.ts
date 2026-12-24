import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

import { frameOf, languageAt, languageOfCode, QUERY_LANGUAGES } from "../../../src/core/highlight/frame";
import { kindOfScope, type Token, toRegExp } from "../../../src/core/highlight/grammar";
import { Highlighter } from "../../../src/core/highlight/highlighter";
import {
  codeBlock,
  frameMarkdown,
  inlineCode,
  messageMarkdown,
  messageParts,
} from "../../../src/core/highlight/markdown";
import { linesOf } from "../../../src/core/positions";

const SYNTAXES = path.resolve(__dirname, "../../../../syntaxes");
const reads: string[] = [];
const highlighter = new Highlighter((language) => {
  reads.push(language);
  return fs.readFileSync(path.join(SYNTAXES, `${language}.tmLanguage.json`), "utf8");
});
const kinds = (tokens: readonly Token[]) =>
  tokens.filter((t) => t.text.trim()).map((t) => [t.text.trim(), t.kind]);
const text = (tokens: readonly Token[]) => tokens.map((t) => t.text).join("");

const RULE = `name: LSASS access
configurations:
  sentinel:
    status: PRODUCTION
    query: |
      DeviceProcessEvents
      | where FileName in~ ("lsass.exe") and Timestamp > ago(1h)
  splunk:
    query: |-
      index=main sourcetype=sysmon
  elastic:
    query: process where true
`;
const LINES = linesOf(RULE);
const range = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});

describe("highlight: the shipped grammars, outside an editor", () => {
  it("reads every query language's grammar, and gives back the code it was given", () => {
    const code = `// a comment\n| where Name == "x" and Count > 10 or not(foo) # end\n`;
    for (const language of QUERY_LANGUAGES) {
      assert.ok(highlighter.knows(language), language);
      const tokens = highlighter.tokens(code, language);
      assert.equal(text(tokens), code, language);
      assert.ok(tokens.length > 3, `${language}: ${tokens.length} tokens`);
    }
  });

  it("colours KQL as the editor does: tables, operators, functions, strings, numbers, comments", () => {
    const tokens = highlighter.tokens(`DeviceProcessEvents\n| where A == "b" // why\n| take 10`, "kql");
    const of = (word: string) => tokens.find((t) => t.text.trim() === word)?.kind;
    assert.equal(of("where"), "keyword");
    assert.equal(of('"b"'), "string");
    assert.equal(of("10"), "number");
    assert.equal(of("// why"), "comment");
  });

  it("keeps a string's quote or a comment to the end of the code when nothing closes it", () => {
    const code = `| where A == "never closed`;
    const tokens = highlighter.tokens(code, "kql");
    assert.equal(text(tokens), code);
  });

  it("colours YAML: keys, scalars by type, comments, lists and block scalars", () => {
    const tokens = highlighter.tokens(
      `name: A rule # note\nenabled: true\nversion: 3\nwhen: "x: y"\n- item\nquery: |\n  a: b\nnext: 1`,
      "opentide-yaml",
    );
    assert.deepEqual(kinds(tokens), [
      ["name", "key"],
      [":", "text"],
      ["A rule", "string"],
      ["# note", "comment"],
      ["enabled", "key"],
      [":", "text"],
      ["true", "constant"],
      ["version", "key"],
      [":", "text"],
      ["3", "number"],
      ["when", "key"],
      [":", "text"],
      ['"x: y"', "string"],
      ["-", "text"],
      ["item", "string"],
      ["query", "key"],
      [":", "text"],
      ["|", "operator"],
      // Inside the block scalar nothing is a key.
      ["a: b", "string"],
      ["next", "key"],
      [":", "text"],
      ["1", "number"],
    ]);
  });

  it("shows a language without a grammar plain, reads a grammar once, and never a path", () => {
    assert.deepEqual(highlighter.tokens("x y", "../secrets"), [{ kind: "text", text: "x y" }]);
    assert.ok(!reads.includes("../secrets"));
    const none = new Highlighter(() => undefined);
    assert.equal(none.knows("kql"), false);
    assert.deepEqual(none.tokens("a", "kql"), [{ kind: "text", text: "a" }]);
    const broken = new Highlighter(() => "{");
    assert.deepEqual(broken.tokens("a", "kql"), [{ kind: "text", text: "a" }]);
    highlighter.tokens("a", "kql");
    highlighter.tokens("b", "kql");
    assert.equal(reads.filter((l) => l === "kql").length, 1);
  });

  it("reads inline case flags, nested too, which a JavaScript pattern of VS Code 1.91 has not", () => {
    const nested = toRegExp(String.raw`(?i:in(?i:side)?\b|(?:a|b)c)`);
    assert.deepEqual("IN Inside bC".match(nested ?? /$^/g), ["IN", "Inside", "bC"]);
    assert.equal(toRegExp("(?i)where")?.flags.includes("i"), true);
    assert.equal(toRegExp("(")?.source, undefined);
  });

  it("maps scopes to kinds by their most specific prefix", () => {
    assert.equal(kindOfScope("constant.numeric.kql"), "number");
    assert.equal(kindOfScope("constant.language"), "constant");
    assert.equal(kindOfScope("keyword.operator.logical"), "operator");
    assert.equal(kindOfScope("keyword.control"), "keyword");
    assert.equal(kindOfScope("punctuation"), "text");
    assert.equal(kindOfScope(undefined), "text");
  });

  it("is fast enough for a hover: 30 KB of KQL well under a second", () => {
    const code = `| where FileName in~ ("lsass.exe") and Timestamp > ago(1h)\n`.repeat(500);
    const began = performance.now();
    assert.equal(text(highlighter.tokens(code, "kql")), code);
    assert.ok(performance.now() - began < 1000);
  });
});

describe("highlight: the lines a problem is about", () => {
  it("knows the language of a query by its platform, or by the problem's code", () => {
    assert.equal(languageAt(LINES, 6), "kql");
    assert.equal(languageAt(LINES, 9), "spl");
    assert.equal(languageAt(LINES, 0), "yaml");
    assert.equal(languageAt(LINES, 3), "yaml");
    assert.equal(languageAt(LINES, 4), "yaml");
    assert.equal(languageOfCode("eql_parse_error"), "eql");
    assert.equal(languageOfCode("schema_violation"), undefined);
    assert.equal(languageOfCode(undefined), undefined);
    // A query's own indentation is not a key above it.
    const indented = linesOf(
      "configurations:\n  sentinel:\n    query: |\n      T\n        | where a\n          and b",
    );
    assert.equal(languageAt(indented, 5), "kql");
    // A block scalar that is no query stays YAML.
    assert.equal(languageAt(linesOf("description: |\n  some text"), 1), "yaml");
  });

  it("frames a query's line with the one before it, without their common indentation", () => {
    const frame = frameOf(LINES, range(6, 22, 25));
    assert.deepEqual(frame, {
      language: "kql",
      start: 6,
      lines: ["DeviceProcessEvents", `| where FileName in~ ("lsass.exe") and Timestamp > ago(1h)`],
      mark: { line: 1, from: 16, to: 19 },
    });
    // The first line of a query stands alone: `query: |` is YAML.
    assert.deepEqual(frameOf(LINES, range(5, 6, 10))?.lines, ["DeviceProcessEvents"]);
    assert.equal(frameOf(linesOf(""), range(0, 0, 0)), undefined);
    assert.equal(frameOf(LINES, range(99, 0, 1)), undefined);
  });

  it("cuts a long line around the span, and marks the same text in it", () => {
    const long = `${"a".repeat(300)}BAD${"b".repeat(300)}`;
    const frame = frameOf(linesOf(long), range(0, 300, 303));
    const row = frame?.lines[0] ?? "";
    assert.ok(row.length <= 122, String(row.length));
    assert.equal(row.slice(frame?.mark.from, frame?.mark.to), "BAD");
    assert.ok(row.startsWith("…") && row.endsWith("…"));
  });

  it("marks one character at least, and to the end of a line for a span over several", () => {
    assert.deepEqual(frameOf(linesOf("abc"), range(0, 1, 1))?.mark, { line: 0, from: 1, to: 2 });
    const several = { start: { line: 0, character: 1 }, end: { line: 3, character: 0 } };
    assert.deepEqual(frameOf(linesOf("abc  \nd\ne\nf"), several)?.mark, { line: 0, from: 1, to: 3 });
  });
});

describe("highlight: Markdown for hovers and tooltips", () => {
  it("fences code so that nothing in it closes the block", () => {
    assert.equal(codeBlock("a", "kql"), "```kql\na\n```");
    assert.equal(codeBlock("a ``` b", "kql"), "````kql\na ``` b\n````");
  });

  it("underlines the span under its line", () => {
    const frame = frameOf(LINES, range(6, 22, 25));
    assert.ok(frame);
    assert.equal(
      frameMarkdown(frame),
      [
        "```kql",
        "DeviceProcessEvents",
        `| where FileName in~ ("lsass.exe") and Timestamp > ago(1h)`,
        "                ‾‾‾",
        "```",
      ].join("\n"),
    );
  });

  it("finds the code a message quotes, and leaves apostrophes alone", () => {
    assert.deepEqual(
      messageParts(`unknown table "Foo", did you mean \`Bar\`? It doesn't match 'x y'.`)
        .filter((p) => p.code)
        .map((p) => p.text),
      ["Foo", "Bar", "x y"],
    );
    assert.deepEqual(
      messageParts("the rule's name isn't set").map((p) => p.code),
      [false],
    );
    assert.deepEqual(messageParts(""), []);
  });

  it("colours quoted code with theme colours, and lets no text of a file through as HTML or Markdown", () => {
    const html = inlineCode([
      { kind: "string", text: `<img src=x onerror=alert(1)>` },
      { kind: "text", text: "[a](command:evil) `" },
    ]);
    assert.match(html, /^<code><span style="color:var\(--vscode-debugTokenExpression-string\);">/);
    assert.doesNotMatch(html, /<img|\]\(|`/);
    const message = messageMarkdown('bad <b> value "x</code>" in [l](command:evil)', (code) => [
      { kind: "text", text: code },
    ]);
    assert.doesNotMatch(message, /<b>|\]\(command|x<\/code>/);
    assert.equal((message.match(/<code>/g) ?? []).length, 1);
  });

  it("uses only colours VS Code's Markdown lets through: one var() of a theme colour, ended with a semicolon", () => {
    const tokens = highlighter.tokens(`T | where a == "b" and c > 1 // d`, "kql");
    const styles = [...inlineCode(tokens).matchAll(/style="([^"]*)"/g)].map((m) => m[1] ?? "");
    assert.ok(styles.length > 3);
    for (const style of styles) assert.match(style, /^color:var\(--vscode-[a-zA-Z-]+\);$/);
  });
});
