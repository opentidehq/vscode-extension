import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

import { codeTokens } from "../../../src/core/highlight/excerpts";
import {
  frameOf,
  languageAt,
  languageId,
  languageOfCode,
  languageOfPlatform,
  QUERY_LANGUAGES,
} from "../../../src/core/highlight/frame";
import { kindOfScope, type Token, toRegExp } from "../../../src/core/highlight/grammar";
import { Highlighter } from "../../../src/core/highlight/highlighter";
import { frameHtml, highlightFences, messageHtml } from "../../../src/core/highlight/html";
import {
  codeBlock,
  frameMarkdown,
  inlineCode,
  messageMarkdown,
  messageParts,
  TOKEN_COLORS,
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

  it("reads a YAML line with a long run of spaces or dashes once, not once from every character", () => {
    for (const code of [`a${" ".repeat(60_000)}x`, "- ".repeat(30_000)]) {
      const began = performance.now();
      assert.equal(text(highlighter.tokens(code, "yaml")), code);
      assert.ok(performance.now() - began < 500);
    }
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
    // Elastic's language is the rule type's, or the block's for the types with a choice.
    const elastic = (...settings: string[]) =>
      languageAt(
        linesOf(
          [
            "configurations:",
            "  elastic:",
            ...settings.map((s) => `    ${s}`),
            "    query: |",
            "      x",
          ].join("\n"),
        ),
        3 + settings.length,
      );
    assert.equal(elastic("type: esql"), "esql");
    assert.equal(elastic("type: eql   # sequences", "name: x"), "eql");
    assert.equal(elastic("type: threshold", "language: lucene"), "lucene");
    assert.equal(elastic("type: query"), "kuery");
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

describe("highlight: queries inside YAML", () => {
  const kindOf = (code: string, word: string) =>
    highlighter.tokens(code, "yaml").find((t) => t.text.trim() === word)?.kind;

  it("colours the query of a rule's excerpt in its own language, and gives back the text", () => {
    assert.equal(text(highlighter.tokens(RULE, "yaml")), RULE);
    assert.equal(kindOf(RULE, "query"), "key");
    assert.equal(kindOf(RULE, "where"), "keyword");
    assert.equal(kindOf(RULE, "ago"), "function");
    // Without the platform above it there is no telling the language: it stays a string.
    assert.equal(kindOf("query: |\n  T\n  | where a", "where"), undefined);
    // A blank first line, and a block that ends the excerpt.
    assert.equal(
      kindOf("configurations:\n  sentinel:\n    query: |\n\n      T | where a", "where"),
      "keyword",
    );
  });

  it("knows every query the Tide YAML grammar embeds", () => {
    interface Rule {
      begin?: string;
      contentName?: string;
      patterns?: Rule[];
    }
    const grammar = JSON.parse(fs.readFileSync(path.join(SYNTAXES, "tide.tmLanguage.json"), "utf8")) as {
      patterns: Rule[];
    };
    const names = (rule: Rule) => /\(([a-z_|]+)\)/.exec(rule.begin ?? "")?.[1]?.split("|") ?? [];
    const seen: string[] = [];
    const walk = (rule: Rule, platforms: readonly string[]) => {
      const language = /^meta\.embedded\.block\.(\w+)$/.exec(rule.contentName ?? "")?.[1];
      for (const platform of language ? platforms : [])
        for (const key of names(rule)) {
          const lines = linesOf(`configurations:\n  ${platform}:\n    ${key}: |\n      x`);
          assert.equal(languageAt(lines, 3), language, `${platform}.${key}`);
          seen.push(platform);
        }
      for (const inner of rule.patterns ?? []) walk(inner, platforms);
    };
    const blocks =
      grammar.patterns.find((rule) => rule.begin?.startsWith("^(configurations)"))?.patterns ?? [];
    for (const block of blocks) if (!names(block).includes("elastic")) walk(block, names(block));
    assert.equal(new Set(seen).size, 11, seen.join());
  });
});

describe("highlight: excerpts for the panels", () => {
  it("gives the tokens of the code and of the code a message quotes, by their text", () => {
    const code = codeTokens(highlighter, "kql", ["T | where a", null], ["unknown column `ago` in 'T'", null]);
    assert.deepEqual(Object.keys(code).sort(), ["T", "T | where a", "ago"]);
    assert.ok(code["T | where a"]?.some((t) => t.kind === "keyword"));
    assert.deepEqual(codeTokens(highlighter, "cobol", ["x"]), {});
    assert.deepEqual(codeTokens(highlighter, undefined, ["x"]), {});
  });

  it("has a colour in kit.css for every kind, the one hovers use", () => {
    const css = fs.readFileSync(path.resolve(SYNTAXES, "../webview/panels-kit/kit.css"), "utf8");
    for (const [kind, color] of Object.entries(TOKEN_COLORS))
      assert.match(css, new RegExp(`\\.tok-${kind} \\{\\s*color: var\\(--vscode-${color}\\);`), kind);
  });

  it("reads a language's name as opentide and Markdown write it", () => {
    assert.equal(languageId("ES|QL"), "esql");
    assert.equal(languageId("kusto"), "kql");
    assert.equal(languageId("SPL"), "spl");
    assert.equal(languageOfPlatform("splunk"), "spl");
    assert.equal(languageOfPlatform("elastic"), undefined);
  });
});

describe("highlight: HTML for the Markdown preview", () => {
  it("colours the fences whose language it knows, and leaves the others to the preview", () => {
    const page = [
      "# x",
      "```yaml",
      "name: a",
      "",
      "id: 1",
      "```",
      "text",
      "```kusto",
      "T | where a < 1",
      "```",
      "```toml",
      "a = 1",
      "```",
      "```text",
      "opentide validate",
      "```",
      "```text",
      "✗ broken",
      "```",
    ].join("\n");
    const html = highlightFences(page, highlighter);
    assert.match(html, /<span class="hljs-attr">name<\/span>/);
    assert.match(html, /<span class="hljs-keyword">where<\/span>/);
    // What a query holds is text, never markup.
    assert.match(html, /&#60; <span class="hljs-number">1/);
    assert.match(html, /```toml\na = 1\n```/);
    assert.match(html, /```shell\nopentide validate\n```/);
    assert.match(html, /```text\n✗ broken\n```/);
    assert.equal(html.match(/<pre class="hljs">/g)?.length, 2);
  });

  it("underlines a problem's span on its line", () => {
    const frame = frameOf(LINES, range(6, 14, 22));
    assert.ok(frame);
    const html = frameHtml(frame, highlighter, "warning");
    const wave =
      /<span style="text-decoration:underline wavy var\(--vscode-editorWarning-foreground\)[^"]*">(.*?)<\/span>/;
    assert.equal(wave.exec(html)?.[1]?.replace(/<[^>]+>/g, ""), "FileName");
    assert.match(html, /DeviceProcessEvents/);
  });

  it("colours the code a message quotes and escapes the rest", () => {
    assert.equal(
      messageHtml("a < b: `where`\nnext", highlighter, "kql"),
      'a &#60; b: <code><span class="hljs-keyword">where</span></code><br>next',
    );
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
