// The handoff from the TextMate grammar to the language server's semantic tokens (the QA report
// docs/qa/highlighting-v0.3.0.md, on the branch test/wasi-e2e-2026-11-21 only): the YAML structure must have the
// colours before the server's tokens that it has after.
// The grammar (syntaxes/tide.tmLanguage.json, the highlights zip's as it is) is run here with vscode-textmate, the
// tokenizer VS Code uses, and every token of representative rules is checked against the semantic token type the
// server gives the same text (taken from a run of the server on these rules).
import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The scopes opentide's generator gives the YAML structure (opentide#1809): a YAML file's, under the scopes of the token
 * type the server gives the same text; contrib/highlighting.json lists them first.
 */
const KEY = "entity.name.tag.yaml.tide";
const OPERATOR = "punctuation.separator.key-value.tide";
const OPERATOR_LIST = "punctuation.definition.list.begin.tide";
const VALUE = "string.unquoted.plain.out.yaml.tide";
const VALUE_BLOCK = "string.unquoted.block.yaml.tide";
const ENUM_VALUE = "support.constant.enum.tide";

const require = createRequire(import.meta.url);
const vsctm = require("vscode-textmate");
const onig = require("vscode-oniguruma");

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

/** The types of the server's legend: opentide's `LSP_TOKEN_TYPES`, which `initialize` declares. */
const LEGEND = [
  "namespace",
  "type",
  "class",
  "enum",
  "interface",
  "struct",
  "typeParameter",
  "parameter",
  "variable",
  "property",
  "enumMember",
  "event",
  "function",
  "method",
  "macro",
  "keyword",
  "modifier",
  "comment",
  "string",
  "number",
  "regexp",
  "operator",
  "decorator",
];

const SCOPE_BY_NAME = new Map(pkg.contributes.grammars.map((g) => [g.scopeName, g.path]));

async function makeRegistry() {
  const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
  await onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  return new vsctm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns) => new onig.OnigScanner(patterns),
      createOnigString: (text) => new onig.OnigString(text),
    }),
    loadGrammar: async (scope) => {
      const path = SCOPE_BY_NAME.get(scope);
      return path ? vsctm.parseRawGrammar(readFileSync(join(root, path), "utf8"), path) : null;
    },
  });
}

/** Tokenize a document: per line, the tokens with their text and their scopes (the grammar's own scope first). */
async function tokenize(text, scopeName = "source.opentide-yaml") {
  const grammar = await (await makeRegistry()).loadGrammar(scopeName);
  let state = vsctm.INITIAL;
  return text.split("\n").map((line) => {
    const result = grammar.tokenizeLine(line, state);
    state = result.ruleStack;
    const tokens = result.tokens.map((token) => ({
      text: line.slice(token.startIndex, token.endIndex),
      start: token.startIndex,
      end: token.endIndex,
      scopes: token.scopes.slice(1),
    }));
    return Object.assign(tokens, { line });
  });
}

/**
 * The token of the first line that contains `row` which covers `text` (its first occurrence in that line, or the
 * `nth`): the scopes of what a reader sees at that text.
 */
function tokenAt(lines, row, text, nth = 0) {
  const tokens = lines.find((line) => line.line.includes(row));
  assert.ok(tokens, `no line contains ${JSON.stringify(row)}`);
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = tokens.line.indexOf(text, offset + 1);
  assert.ok(offset >= 0, `${JSON.stringify(row)} has no ${JSON.stringify(text)}`);
  const token = tokens.find((t) => t.start <= offset && offset < t.end);
  assert.ok(token, `no token at ${offset} of ${JSON.stringify(tokens.line)}`);
  return token;
}

const lastScope = (lines, row, text, nth) => tokenAt(lines, row, text, nth).scopes.at(-1);
const scopesOf = (lines, row, text, nth) => tokenAt(lines, row, text, nth).scopes;

const KQL_RULE = `name: HL KQL

metadata:
  uuid: 6bd65871-e768-4bb7-875b-570909c287a5
  schema: rule::1.0
  version: 1
  created: 2026-11-22
  tlp: amber
  author: qa
  contributors:
    - Acme
    - qa

description: Processes opening a handle to lsass.exe.

detection_model: 00000000-0000-4000-8006-000000000007

response:
  alert_severity: Informational

configurations:
  sentinel:
    schema: platform::sentinel::1.0
    status: STAGING
    enabled: true
    query: |
      SecurityEvent
      | where TimeGenerated > ago(1d)
    scheduling:
      interval: 1h
      fields: [proc.name, proc.pname]
`;

const ESQL_RULE = `name: HL ESQL

description: |
  # What it finds
  Elastic ESQL with \`code\` and a list:
  - one

configurations:
  elastic:
    schema: platform::elastic::1.0
    status: STAGING
    type: esql
    query: |
      FROM logs-* | WHERE process.name == "cmd.exe"
    scheduling:
      interval: PT1H
`;

/** What the server's semantic token type is for the text on a line, from a run of the server on these rules. */
const KQL_TYPES = [
  // [a text of the line, the text, the server's token type]
  ["name: HL KQL", "name", "property"],
  ["name: HL KQL", "HL KQL", "string"],
  ["uuid: 6bd65871", "uuid", "property"],
  ["uuid: 6bd65871", "6bd65871-e768-4bb7-875b-570909c287a5", "number"],
  ["schema: rule::1.0", "rule::1.0", "type"],
  ["version: 1", "1", "number"],
  ["created: 2026-11-22", "2026-11-22", "string"],
  ["tlp: amber", "amber", "enumMember"],
  ["author: qa", "qa", "string"],
  ["description: Processes", "Processes opening a handle to lsass.exe.", "string"],
  ["detection_model:", "00000000-0000-4000-8006-000000000007", "number"],
  ["alert_severity:", "Informational", "enumMember"],
  ["schema: platform::sentinel", "platform::sentinel::1.0", "string"],
  ["status: STAGING", "STAGING", "string"],
  ["enabled: true", "true", "enumMember"],
  ["interval: 1h", "1h", "string"],
  ["fields: [proc.name", "[proc.name, proc.pname]", "string"],
];

/** Keys, and the line each is on: the key is a property, the colon after it an operator. */
const KQL_KEYS = [
  ["uuid: 6bd65871", "uuid"],
  ["schema: rule::1.0", "schema"],
  ["status: STAGING", "status"],
  ["interval: 1h", "interval"],
  ["configurations:", "configurations"],
  ["sentinel:", "sentinel"],
  ["query: |", "query"],
];

describe("highlighting: the grammar's colours are the server's, for the YAML structure", () => {
  const tokenTypeScopes = pkg.contributes.semanticTokenScopes.find(
    (entry) => entry.language === "opentide-yaml",
  ).scopes;
  /** Whether `scope` is one a theme resolves like one of the scopes the semantic token type maps to. */
  const underType = (scope, type) =>
    tokenTypeScopes[type].some((mapped) => scope === mapped || scope.startsWith(`${mapped}.`));
  let kql;
  let esql;

  before(async () => {
    kql = await tokenize(KQL_RULE);
    esql = await tokenize(ESQL_RULE);
  });

  it("gives every construct a last scope under the scopes of the token type the server gives it", () => {
    for (const [row, text, type] of KQL_TYPES) {
      const scope = lastScope(kql, row, text);
      assert.ok(
        underType(scope, type),
        `${JSON.stringify(row)} ${JSON.stringify(text)}: the server says ${type} (${tokenTypeScopes[type]}), the grammar's last scope is ${scope}`,
      );
    }
  });

  it("splits a key from its colon: the key is a property, the colon punctuation of its own", () => {
    // The server gives the colon no token (it did, as an operator, up to opentide 1.0.0-rc.4): the grammar's scope stays.
    for (const [row, key] of KQL_KEYS) {
      assert.ok(underType(lastScope(kql, row, key), "property"), `${key}: ${lastScope(kql, row, key)}`);
      assert.equal(lastScope(kql, row, ":"), OPERATOR, `${key}'s colon`);
    }
  });

  it("paints a date and a value that starts with digits as one string, not as numbers", () => {
    assert.equal(lastScope(kql, "created:", "2026-11-22"), VALUE);
    assert.equal(lastScope(kql, "interval:", "1h"), VALUE);
    // …and a UUID that starts with digits is a UUID, not a number followed by text.
    assert.equal(
      lastScope(kql, "detection_model:", "00000000-0000-4000-8006-000000000007"),
      "constant.numeric.uuid.tide",
    );
  });

  it("paints list items as the server does: the dash punctuation of its own, the value a string", () => {
    assert.equal(lastScope(kql, "- Acme", "-"), OPERATOR_LIST);
    assert.equal(lastScope(kql, "- Acme", "Acme"), VALUE);
  });

  it("paints Markdown text of a description as strings, with the marks the server gives them", () => {
    assert.ok(underType(lastScope(esql, "# What it finds", "# What it finds"), "type"));
    assert.ok(scopesOf(esql, "# What it finds", "What").includes(VALUE_BLOCK));
    assert.ok(underType(lastScope(esql, "Elastic ESQL with", "`code`"), "regexp"));
    // not `constant.regexp`, which Dark+ and Dark Modern colour #646695 (3.0:1)
    assert.equal(lastScope(esql, "Elastic ESQL with", "`code`"), "variable.other.constant.markdown.tide");
    assert.ok(
      !tokenTypeScopes.regexp.some((scope) => scope.startsWith("constant.regexp")),
      tokenTypeScopes.regexp,
    );
    assert.equal(lastScope(esql, "- one", "- "), "punctuation.definition.list.markdown.tide");
  });

  it("leaves a query to the embedded grammar, and the server", () => {
    const where = tokenAt(kql, "| where TimeGenerated", "where");
    assert.ok(where.scopes.includes("meta.embedded.block.kql"), JSON.stringify(where));
    // a keyword of a query grammar is under `keyword.control`, where VS Code maps the server's `keyword` type
    assert.ok(underType(where.scopes.at(-1), "keyword"), where.scopes.at(-1));
  });

  describe("Elastic queries", () => {
    const embeddedAt = (lines, row, text) =>
      scopesOf(lines, row, text).find((scope) => scope.startsWith("meta.embedded."));

    it("embeds ES|QL when `type: esql` comes before the query, and colours its keywords", () => {
      assert.equal(embeddedAt(esql, "FROM logs", "FROM"), "meta.embedded.block.esql");
      const from = tokenAt(esql, "FROM logs", "FROM");
      assert.ok(
        from.scopes.some((scope) => scope.startsWith("keyword")),
        `FROM: ${from.scopes}`,
      );
      assert.ok(underType(from.scopes.at(-1), "keyword"), from.scopes.at(-1));
      // the type: line: a key, a colon and an enumeration member, as the server's `enumMember` token has it
      assert.equal(lastScope(esql, "type: esql", "esql"), ENUM_VALUE);
      assert.equal(lastScope(esql, "type: esql", ":"), OPERATOR);
    });

    it("embeds EQL for `type: eql`", async () => {
      const lines = await tokenize(
        'configurations:\n  elastic:\n    type: eql\n    query: |\n      process where process.name == "cmd.exe"\n',
      );
      assert.equal(embeddedAt(lines, "process where", "where"), "meta.embedded.block.eql");
    });

    it("embeds Kuery or Lucene for `language:` written before the query, in a block or inline", async () => {
      for (const [language, scope] of [
        ["kuery", "meta.embedded.block.kuery"],
        ["lucene", "meta.embedded.block.lucene"],
      ]) {
        const block = await tokenize(
          `configurations:\n  elastic:\n    type: query\n    language: ${language}\n    query: |\n      process.name: "cmd.exe"\n`,
        );
        assert.equal(embeddedAt(block, "process.name", '"cmd.exe"'), scope, `${language} block`);
        const inline = await tokenize(
          `configurations:\n  elastic:\n    language: ${language}\n    query: process.name: "cmd.exe"\n`,
        );
        assert.equal(embeddedAt(inline, "query: process.name", '"cmd.exe"'), scope, `${language} inline`);
        assert.equal(lastScope(block, "language:", language), ENUM_VALUE, language);
      }
    });

    it("embeds a quoted inline query between its quotes, not as one string, and keeps a trailing comment", async () => {
      const lines = await tokenize(
        [
          "configurations:",
          "  crowdstrike:",
          "    query: '#event_simpleName=ProcessRollup2 | groupBy([ComputerName])'  # note",
          "  sentinel:",
          '    query: "SecurityEvent | where Computer != \\"lab\\""',
          "  splunk:",
          "    query: index=main | stats count by host # plain",
          "  elastic:",
          "    language: kuery",
          "    query: 'process.name: \"cmd.exe\"' # k",
          "",
        ].join("\n"),
      );
      for (const [row, embedded] of [
        ["groupBy", "meta.embedded.block.cql"],
        ["SecurityEvent", "meta.embedded.block.kql"],
        ["index=main", "meta.embedded.block.spl"],
        ["process.name", "meta.embedded.block.kuery"],
      ]) {
        const tokens = lines.find((line) => line.line.includes(row));
        const value = tokens.line.indexOf(":") + 2;
        const comment = tokens.line.search(/[ \t]+#(?!e)/);
        const inside = tokens.filter((t) => t.start >= value && (comment < 0 || t.end <= comment));
        const [first, last] = [inside[0], inside.at(-1)];
        const quoted = /['"]/.test(tokens.line[value]);
        for (const token of quoted ? inside.slice(1, -1) : inside) {
          assert.ok(token.scopes.includes(embedded), `${row}: ${JSON.stringify(token)}`);
          // the YAML side gives the query no string scope: only the query grammar's own strings are strings
          assert.ok(
            !token.scopes.some((scope) => scope.endsWith(".tide") && scope.startsWith("string.")),
            `${row}: ${JSON.stringify(token)}`,
          );
        }
        if (quoted) {
          assert.match(
            first.scopes.at(-1),
            /punctuation\.definition\.string\.begin/,
            `${row}: ${JSON.stringify(first)}`,
          );
          assert.match(
            last.scopes.at(-1),
            /punctuation\.definition\.string\.end/,
            `${row}: ${JSON.stringify(last)}`,
          );
          assert.equal(first.text, tokens.line[value]);
        }
      }
      const pipe = tokenAt(lines, "groupBy", "|");
      assert.ok(pipe.scopes.at(-1).startsWith("keyword.operator.pipe"), JSON.stringify(pipe));
      assert.ok(
        !tokenAt(lines, "groupBy", "ProcessRollup2").scopes.some((scope) => scope.startsWith("string.")),
      );
      for (const [row, comment] of [
        ["groupBy", "# note"],
        ["index=main", "# plain"],
        ["process.name", "# k"],
      ])
        assert.equal(lastScope(lines, row, comment), "comment.line.opentide", `${row} ${comment}`);
    });

    it("embeds Kuery for `type: query` with no language before the query, Elastic's default", async () => {
      const lines = await tokenize(
        "configurations:\n  elastic:\n    type: query\n    query: |\n      process.name: x\n    language: kuery\n",
      );
      assert.equal(embeddedAt(lines, "process.name", "process.name"), "meta.embedded.block.kuery");
    });

    it("falls back to the server when the language is not written before the query", async () => {
      for (const text of [
        "configurations:\n  elastic:\n    status: STAGING\n    query: |\n      process.name: x\n",
        "configurations:\n  elastic:\n    query: process.name: x\n",
      ]) {
        for (const line of await tokenize(text))
          for (const token of line)
            assert.equal(
              token.scopes.some((scope) => scope.startsWith("meta.embedded.")),
              false,
              `${JSON.stringify(text)}: ${JSON.stringify(token)}`,
            );
      }
    });

    it("does not read a query of unknown language as YAML: its block is text, not keys and values", async () => {
      for (const text of [
        'configurations:\n  elastic:\n    type: query\n    query: |\n      process.name: "x" and\n      user.name: bob\n    language: kuery\n',
        'configurations:\n  elastic:\n    query: |\n      process.name: "x" and\n      user.name: bob\n',
      ]) {
        const lines = await tokenize(text);
        for (const row of ["process.name:", "user.name:"]) {
          const scopes = lines.find((line) => line.line.includes(row)).flatMap((token) => token.scopes);
          assert.equal(scopes.includes(KEY), false, `${row} in ${JSON.stringify(text)}`);
          assert.equal(scopes.includes(VALUE), false, `${row} in ${JSON.stringify(text)}`);
        }
      }
    });

    it("ends a block scalar of a list item with the item's next key", async () => {
      const lines = await tokenize(
        "references:\n  - description: |\n      hello\n    url: https://x.y\n  - name: z\n",
      );
      assert.ok(underType(lastScope(lines, "url:", "url"), "property"), lastScope(lines, "url:", "url"));
      assert.equal(lastScope(lines, "url:", "https://x.y"), VALUE);
      assert.equal(lastScope(lines, "hello", "hello"), VALUE_BLOCK);
    });

    it("leaves a comment after an inline query out of the embedded language", async () => {
      const lines = await tokenize(
        'configurations:\n  elastic:\n    language: kuery\n    query: process.name: "x" # why\n',
      );
      assert.equal(
        scopesOf(lines, "query:", "# why").some((scope) => scope.startsWith("meta.embedded.")),
        false,
      );
      assert.equal(embeddedAt(lines, "query:", "process"), "meta.embedded.block.kuery");
    });

    it("keeps the language to the Elastic block: another platform's `type: esql` embeds nothing esql", async () => {
      const lines = await tokenize(
        "configurations:\n  sentinel:\n    type: esql\n    query: |\n      FROM x\n",
      );
      assert.notEqual(embeddedAt(lines, "FROM x", "FROM"), "meta.embedded.block.esql");
    });

    it("ends the language with the Elastic block", async () => {
      const lines = await tokenize(
        "configurations:\n  elastic:\n    type: esql\n    query: |\n      FROM x\n  sentinel:\n    query: |\n      SecurityEvent\n",
      );
      assert.equal(embeddedAt(lines, "FROM x", "FROM"), "meta.embedded.block.esql");
      assert.equal(embeddedAt(lines, "SecurityEvent", "SecurityEvent"), "meta.embedded.block.kql");
    });
  });

  describe("the manifest", () => {
    it("maps every token type of the server's legend to scopes, for opentide-yaml", () => {
      assert.deepEqual(Object.keys(tokenTypeScopes).sort(), [...LEGEND].sort());
      for (const [type, scopes] of Object.entries(tokenTypeScopes)) {
        assert.ok(scopes.length > 0, type);
        for (const scope of scopes) assert.match(scope, /^[a-z][a-z.-]*[a-z]$/, `${type}: ${scope}`);
      }
    });

    it("tells VS Code the language of every embedded scope the grammar uses", () => {
      const grammar = pkg.contributes.grammars.find((g) => g.language === "opentide-yaml");
      const text = readFileSync(join(root, "syntaxes", "tide.tmLanguage.json"), "utf8");
      const used = new Set(text.match(/meta\.embedded\.block\.[a-z0-9]+/g));
      assert.ok(used.size >= 8, [...used].join());
      for (const scope of used) assert.ok(grammar.embeddedLanguages[scope], `${scope} has no language id`);
      assert.equal(grammar.embeddedLanguages["meta.embedded.block.esql"], "esql");
      assert.equal(grammar.embeddedLanguages["meta.embedded.block.eql"], "eql");
      assert.equal(grammar.embeddedLanguages["meta.embedded.block.kuery"], "kuery");
    });

    it("lists the server's legend as the module declares it, when the module is built", async function () {
      const wasm = join(root, "dist", "wasi", "opentide.wasm");
      if (!existsSync(wasm)) this.skip();
      const child = spawn(
        process.execPath,
        [join(root, "dist", "wasi", "launcher.cjs"), wasm, "lsp", "start"],
        {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          stdio: ["pipe", "pipe", "ignore"],
        },
      );
      const legend = await new Promise((resolve, reject) => {
        let buffer = Buffer.alloc(0);
        const timer = setTimeout(() => reject(new Error("no initialize result in 30 s")), 30_000);
        child.stdout.on("data", (chunk) => {
          buffer = Buffer.concat([buffer, chunk]);
          const header = buffer.indexOf("\r\n\r\n");
          if (header < 0) return;
          const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, header).toString())[1]);
          if (buffer.length < header + 4 + length) return;
          clearTimeout(timer);
          const message = JSON.parse(buffer.subarray(header + 4, header + 4 + length).toString());
          resolve(message.result.capabilities.semanticTokensProvider.legend.tokenTypes);
        });
        const body = Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { processId: null, rootUri: null, capabilities: {} },
          }),
        );
        child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
        child.stdin.write(body);
      }).finally(() => child.kill());
      assert.deepEqual(
        [...legend].sort(),
        Object.keys(tokenTypeScopes).sort(),
        "the server declares a token type that semanticTokenScopes does not map (or the reverse)",
      );
    });
  });

  it("turns semantic highlighting on for every language with a grammar, whatever the theme says", () => {
    // A theme without `semanticHighlighting: true` (High Contrast Light, Quiet Light, Solarized Dark…) would otherwise
    // leave a language to its grammar alone, which colours little but keywords, strings and numbers.
    const defaults = pkg.contributes.configurationDefaults;
    for (const { language } of pkg.contributes.grammars) {
      assert.equal(
        defaults[`[${language}]`]?.["editor.semanticHighlighting.enabled"],
        true,
        `[${language}] has no editor.semanticHighlighting.enabled: true in configurationDefaults`,
      );
    }
  });

  // opentide 1.0.0-rc.5's CQL grammar read the `/*` of an unquoted glob as a block comment that never ended
  // (the extension bridged it until opentide 1.0.0 fixed the zip's grammar, opentide#1854).
  describe("CQL comments", () => {
    const isComment = (token) => token.scopes.some((scope) => scope.startsWith("comment"));

    it("does not read the `/*` of a glob as a comment, on its line or the lines after it", async () => {
      const lines = await tokenize(
        "repo.name=docker/* foo=1\ncount(x) | groupBy([a])\n",
        "source.opentide.cql",
      );
      for (const line of lines.slice(0, 2))
        assert.deepEqual(
          line.filter(isComment).map((token) => token.text),
          [],
          `comment in ${JSON.stringify(line.line)}`,
        );
      assert.ok(
        tokenAt(lines, "groupBy", "groupBy").scopes.some((scope) => scope.startsWith("support.function")),
      );
    });

    it("still colours a block comment and a line comment", async () => {
      const lines = await tokenize(
        "/* c */ repo.name=a // trailing\ncount(x) | foo (/* c */ 1)\n",
        "source.opentide.cql",
      );
      for (const [row, text] of [
        ["/* c */ repo", "/* c */"],
        ["/* c */ repo", "// trailing"],
        ["| foo", "/* c */"],
      ])
        assert.ok(isComment(tokenAt(lines, row, text)), `${row}: ${text}`);
      assert.ok(!isComment(tokenAt(lines, "/* c */ repo", "repo.name")));
    });
  });

  it("highlights a threat, an objective and a rule as opentide-yaml: each type's grammar includes it whole", async () => {
    const samples = ["sentinel-full.yaml", "elastic-esql.yaml", "markdown-rich.yaml"].map((name) =>
      readFileSync(join(root, "test", "fixtures", "highlighting", "samples", "yaml", name), "utf8"),
    );
    for (const language of ["opentide-threat", "opentide-objective", "opentide-rule"]) {
      const entry = pkg.contributes.grammars.find((g) => g.language === language);
      assert.ok(entry, language);
      const tide = pkg.contributes.grammars.find((g) => g.language === "opentide-yaml");
      assert.deepEqual(entry.embeddedLanguages, tide.embeddedLanguages, language);
      for (const text of samples) {
        const own = await tokenize(text, entry.scopeName);
        const yaml = await tokenize(text, "source.opentide-yaml");
        // The same tokens and scopes (tokenize leaves out the root scope, the only difference).
        assert.deepEqual(
          own.map((line) => line.map((t) => [t.start, t.end, t.scopes])),
          yaml.map((line) => line.map((t) => [t.start, t.end, t.scopes])),
          language,
        );
      }
    }
  });

  it("scopes keys, values and enumerations as a YAML file's, which every theme colours", async () => {
    // opentide 1.0.0's `variable.other.property` left keys in the default foreground in GitHub, Dracula and Monokai.
    const lines = await tokenize("metadata:\n  tlp: amber\n  author: qa\nname: 'x'\n");
    assert.equal(lastScope(lines, "metadata:", "metadata"), "entity.name.tag.yaml.tide");
    assert.equal(lastScope(lines, "author:", "qa"), "string.unquoted.plain.out.yaml.tide");
    assert.deepEqual(scopesOf(lines, "tlp:", "amber").slice(-2), [
      "variable.other.enummember.tide",
      "support.constant.enum.tide",
    ]);
    assert.equal(lastScope(lines, "name:", "'x'"), "string.unquoted.plain.out.yaml.tide");
  });

  it("is the zip's grammar unpatched: none of the scopes opentide 1.2.0 and earlier gave keys and values is left", () => {
    // Until opentide#1809 the extension renamed these (scripts/tide-align.mjs); opentide's generator writes the YAML scopes itself.
    const text = readFileSync(join(root, "syntaxes", "tide.tmLanguage.json"), "utf8");
    for (const old of [
      "variable.other.property.tide",
      "string.unquoted.plain.tide",
      "string.unquoted.block.tide",
    ])
      assert.doesNotMatch(text, new RegExp(`"${old.replaceAll(".", "\\.")}["\\s]`), old);
  });
});
