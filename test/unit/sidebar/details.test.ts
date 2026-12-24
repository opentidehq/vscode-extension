import * as assert from "node:assert/strict";

import { linesOf } from "../../../src/core/positions";
import {
  type Facts,
  headline,
  type Problem,
  platformsNode,
  problemMarkdown,
  problemsNode,
} from "../../../src/features/sidebar/details";
import { textOf } from "../../../src/features/sidebar/node";
import { graphFromCatalog, relationsViewModel } from "../../../src/features/sidebar/relationsModel";
import { catalog, ROOT } from "./fixtures";

const RULE = `name: A
configurations:
  sentinel:
    status: PRODUCTION
    query: |
      DeviceEvents | where FileNam == "x"
  splunk:
    status: INERT
`;
const FILE = `${ROOT}/objects/rules/a.yaml`;
const problem = (
  severity: Problem["severity"],
  line: number,
  from: number,
  to: number,
  code?: string,
): Problem => ({
  severity,
  message: `${severity} at ${line}: "FileNam" and \`x\``,
  range: { start: { line, character: from }, end: { line, character: to } },
  ...(code ? { code } : {}),
});
const facts = (extra: Partial<Facts> = {}): Facts => ({
  file: FILE,
  problems: [],
  lines: linesOf(RULE),
  platforms: [
    { id: "sentinel", enabled: true, status: "PRODUCTION", strategy: "RELEASE" },
    { id: "splunk", enabled: false, status: "INERT", strategy: "INERT" },
  ],
  deployment: [],
  ...extra,
});

describe("Details view: problems and platforms", () => {
  it("lists a file's problems, worst first and then by line, each opening its range", () => {
    const node = problemsNode(
      facts({
        problems: [
          problem("info", 0, 0, 4),
          problem("warning", 5, 30, 37, "kql_unknown_column"),
          problem("error", 7, 4, 10, "schema_violation"),
          problem("error", 3, 4, 10, "schema_violation"),
        ],
      }),
      "rel:x",
    );
    assert.equal(node?.label, "Problems");
    assert.equal(node?.description, "4");
    assert.equal(node?.icon, "error");
    assert.equal(node?.collapsed, "expanded");
    assert.deepEqual(
      node?.children?.map((c) => [c.icon, c.description, c.contextValue]),
      [
        ["error", "line 4", "details.problem"],
        ["error", "line 8", "details.problem"],
        ["warning", "line 6", "details.problem"],
        ["info", "line 1", "details.problem.plain"],
      ],
    );
    const warning = node?.children?.[2];
    assert.deepEqual(warning?.command?.args, [
      {
        file: FILE,
        line: 5,
        inPlace: true,
        takeFocus: true,
        range: { start: { line: 5, character: 30 }, end: { line: 5, character: 37 } },
      },
    ]);
    assert.equal(warning?.ref?.kind === "problem" ? warning.ref.code : undefined, "kql_unknown_column");
    assert.equal(warning?.ref?.kind === "problem" ? warning.ref.file : undefined, FILE);
    assert.equal(problemsNode(facts(), "rel:x"), undefined);
  });

  it("shows a problem's line in its own language, and colours the code its message quotes", () => {
    const seen: [string, string][] = [];
    const node = problemsNode(
      facts({
        problems: [problem("warning", 5, 27, 34, "kql_unknown_column"), problem("error", 3, 4, 10)],
        tokens: (code, language) => {
          seen.push([code, language]);
          return [{ kind: "string", text: code }];
        },
      }),
      "p",
    );
    const [yaml, kql] = node?.children ?? [];
    // Made at a hover, one row at a time.
    assert.deepEqual(seen, []);
    assert.match(textOf(yaml?.tooltipMarkdown) ?? "", /```yaml\n/);
    assert.match(
      textOf(kql?.tooltipMarkdown) ?? "",
      /```kql\nDeviceEvents \| where FileNam == "x"\n {21}‾{7}\n```/,
    );
    assert.equal(kql?.tooltipHtml, true);
    assert.deepEqual(seen, [
      ["FileNam", "yaml"],
      ["x", "yaml"],
      ["FileNam", "kql"],
      ["x", "kql"],
    ]);
    // A row of the tree shows text as it is: no backticks, one line.
    assert.equal(headline("a `b` c\nmore"), "a 'b' c");
    assert.doesNotMatch(problemMarkdown(problem("error", 0, 0, 1), undefined), /```/);
  });

  it("lists where a rule runs: each platform's status and the tenants it is deployed to", () => {
    const node = platformsNode(
      facts({
        deployment: [{ platform: "sentinel", tenant: "prod", deployed: true, rule_id: null }],
      }),
      "rel:x",
      ROOT,
    );
    assert.deepEqual(
      node?.children?.map((c) => [c.label, c.description]),
      [
        ["Microsoft Sentinel", "production · on prod"],
        ["Splunk Enterprise Security", "turned off, inert"],
      ],
    );
    assert.deepEqual(node?.children?.[0]?.command?.args, [
      { file: FILE, line: 0, inPlace: true, takeFocus: true, find: "\n  sentinel:" },
    ]);
    assert.equal(platformsNode(facts({ platforms: [] }), "rel:x", ROOT), undefined);
  });

  it("puts them between the object and its relations, and leaves them out for a signal", () => {
    const graph = graphFromCatalog(catalog(), ROOT, "linux");
    const model = relationsViewModel(
      { kind: "ready", graph, uuid: "r1", facts: facts({ problems: [problem("error", 3, 4, 10)] }) },
      false,
    );
    const labels = model.nodes.map((n) => n.label);
    assert.deepEqual(labels.slice(0, 3), ["Suspicious LSASS Access", "Problems", "Platforms"]);
    assert.match(labels[3] ?? "", /^Implements/);
    const plain = relationsViewModel({ kind: "ready", graph, uuid: "s1" }, false);
    assert.ok(!plain.nodes.some((n) => n.label === "Problems" || n.label === "Platforms"));
  });
});
