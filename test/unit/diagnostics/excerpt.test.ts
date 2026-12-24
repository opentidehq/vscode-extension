import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

import { frameOf } from "../../../src/core/highlight/frame";
import { Highlighter } from "../../../src/core/highlight/highlighter";
import { linesOf } from "../../../src/core/positions";
import {
  correctionMarkdown,
  correctionOf,
  type ExplainedProblem,
  explanationPage,
  isExplainedProblem,
  suggestedText,
} from "../../../src/features/diagnostics/excerpt";
import type { Finding, FixEdit } from "../../../src/features/diagnostics/findings";

const SYNTAXES = path.resolve(__dirname, "../../../../syntaxes");
const highlighter = new Highlighter((language) =>
  fs.readFileSync(path.join(SYNTAXES, `${language}.tmLanguage.json`), "utf8"),
);
const LINES = linesOf(`metadata:
  tlp: "ambre"
configurations:
  sentinel:
    query: |
      SecurityEvnt
      | where EventID == 4625
`);
const range = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});
const finding = (...edits: FixEdit[]): Finding => ({
  source: "validate",
  file: "/r.yaml",
  code: "x",
  severity: "error",
  message: "m",
  help: null,
  span: { line: 1 },
  fix: { safe: true, edits },
  related: [],
});

describe("diagnostics: the corrected line in a problem's hover", () => {
  it("reads what a message proposes for the text it marks", () => {
    assert.equal(suggestedText("unknown table `Evnt`; did you mean `Event`?", "Evnt"), "Event");
    assert.equal(suggestedText("'ambre' is no TLP; did you mean 'amber'?", '"ambre"'), '"amber"');
    // About something else than the marked text, or nothing proposed: no guess.
    assert.equal(suggestedText("`a` is unknown; did you mean `b`?", "| where a"), undefined);
    assert.equal(suggestedText("`a` is unknown", "a"), undefined);
    assert.equal(suggestedText("`a`: did you mean `a`?", "a"), undefined);
  });

  it("shows the line as it would be, in the query's language, the new text marked", () => {
    const message = "unknown table `SecurityEvnt`; did you mean `SecurityEvent`?";
    const correction = correctionOf(LINES, { message, range: range(5, 6, 18) });
    assert.ok(correction);
    assert.equal(
      correctionMarkdown(LINES, correction, "kql_table_misspelt"),
      `Corrected:\n\n\`\`\`kql\nSecurityEvent\n${"‾".repeat(13)}\n\`\`\``,
    );
  });

  it("prefers a finding's own fix, and leaves out what is not one change on one line", () => {
    const problem = { message: "m", range: range(1, 7, 14) };
    const edit = { line: 2, column: 8, end_line: 2, end_column: 15, replacement: '"amber"' };
    const correction = correctionOf(LINES, problem, finding(edit));
    assert.deepEqual(correction, { range: range(1, 7, 14), text: '"amber"' });
    assert.match(
      correctionMarkdown(LINES, correction, undefined) ?? "",
      /```yaml\nmetadata:\n {2}tlp: "amber"\n/,
    );
    assert.equal(correctionOf(LINES, problem, finding(edit, edit)), undefined);
    assert.equal(correctionOf(LINES, problem, finding({ ...edit, replacement: "" })), undefined);
    assert.equal(correctionOf(LINES, problem, finding({ ...edit, replacement: "a\nb" })), undefined);
    assert.equal(correctionOf(LINES, { message: "m", range: range(99, 0, 1) }), undefined);
  });
});

describe("diagnostics: the explanation opened from a problem", () => {
  const PAGE = "# kql_x\n\nMeaning.\n\n```kql\nT | where a\n```\n";
  const at: ExplainedProblem = {
    uri: "file:///r.yaml",
    message: "unknown table `SecurityEvnt`",
    severity: "warning",
    range: range(5, 6, 18),
  };

  it("puts the problem's line and message under the title, then the page in colour", () => {
    const frame = frameOf(LINES, at.range, "kql_x");
    assert.ok(frame);
    const page = explanationPage(PAGE, highlighter, { file: "r.yaml", frame, at });
    const order = [
      "# kql_x",
      "<strong>r.yaml</strong>, line 6",
      "underline wavy",
      "unknown table <code>",
      "Meaning.",
    ];
    const places = order.map((piece) => page.indexOf(piece));
    assert.ok(!places.includes(-1), page);
    assert.deepEqual(
      places,
      [...places].sort((a, b) => a - b),
    );
    assert.match(page, /<span class="hljs-keyword">where<\/span>/);
    assert.ok(!explanationPage(PAGE, highlighter).includes("<strong>"));
  });

  it("takes only a whole problem from a command's argument", () => {
    assert.ok(isExplainedProblem(at));
    for (const bad of [
      undefined,
      null,
      "x",
      {},
      { ...at, uri: 1 },
      { ...at, severity: "x" },
      { ...at, range: {} },
    ])
      assert.ok(!isExplainedProblem(bad), JSON.stringify(bad));
  });
});
