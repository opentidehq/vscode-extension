import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { CommandTree } from "../../../src/core/capabilities/tree";
import {
  docObjectAt,
  docsFolders,
  docsIndex,
  explainEntries,
  explainMarkdown,
  generateChoices,
  generatePhases,
  generateRuns,
  markdownTable,
  pageUuid,
  unreviewedRules,
  vocabularies,
  vocabularyMarkdown,
} from "../../../src/features/runner/bespoke";
import { COMMANDS_FIXTURE } from "../helpers";

const tree = CommandTree.parse(JSON.parse(readFileSync(COMMANDS_FIXTURE, "utf8")));

describe("runner palette commands", () => {
  it("reads generate's phases from its help", () => {
    assert.deepEqual(generatePhases(tree.command("generate")?.help), [
      "schemas",
      "templates",
      "vocabs",
      "snippets",
    ]);
    assert.deepEqual(generatePhases("Generate things."), []);
    assert.deepEqual(generatePhases(undefined), []);
  });

  it("offers generate's subcommands, extract per platform with a globe, then its phases", () => {
    const choices = generateChoices(tree);
    const ids = choices.map((c) => c.id);
    assert.deepEqual(ids.slice(0, 4), ["explorer", "docs", "exports", "extract sentinel"]);
    assert.ok(ids.includes("inflight"));
    assert.ok(!ids.includes("extract"), "extract alone does not run");
    assert.deepEqual(
      choices.filter((c) => c.contactsTenant).map((c) => c.id),
      ["extract sentinel", "extract defender", "extract elastic"],
    );
    assert.deepEqual(
      choices.filter((c) => c.kind === "phase").map((c) => c.id),
      ["schemas", "templates", "vocabs", "snippets"],
    );
  });

  it("runs subcommands alone and phases together", () => {
    const choices = generateChoices(tree);
    const pick = (...ids: string[]) => choices.filter((c) => ids.includes(c.id));
    assert.deepEqual(generateRuns(pick("docs", "schemas", "snippets", "exports")), [
      ["generate", "docs"],
      ["generate", "exports"],
      ["generate", "schemas", "snippets"],
    ]);
    assert.deepEqual(generateRuns(pick("extract elastic")), [["generate", "extract", "elastic"]]);
    assert.deepEqual(generateRuns([]), []);
  });

  it("renders a vocabulary as Markdown: facts, then a table per list", () => {
    const document = {
      vocabulary: {
        name: "tlp",
        title: "Traffic Light Protocol",
        entries: 5,
        staged: false,
        stages: [],
        revisions: [{ revision: "1.0", introduced: 5, removed: 0 }],
        pins: [{ schema: "rule::1.1", field: "metadata.tlp", scoped: false }],
      },
    };
    const markdown = vocabularyMarkdown(document, "opentide --json info vocab tlp");
    assert.ok(markdown.startsWith("# tlp: Traffic Light Protocol\n"));
    assert.ok(markdown.includes("`opentide --json info vocab tlp`"));
    assert.ok(markdown.includes("- **Entries:** 5"));
    assert.ok(markdown.includes("- **Staged:** no"));
    assert.ok(markdown.includes("## Stages\n\nNone."));
    assert.ok(markdown.includes("| Revision | Introduced | Removed |\n| --- | --- | --- |\n| 1.0 | 5 | 0 |"));
    assert.ok(markdown.includes("| rule::1.1 | metadata.tlp | no |"));
    assert.equal(vocabularyMarkdown({}, "x"), "");
    assert.equal(markdownTable([{ a: "x|y" }]), "| A |\n| --- |\n| x\\|y |");
  });

  it("lists vocabularies, unreviewed rules and explain codes from their documents", () => {
    assert.deepEqual(
      vocabularies({ vocabularies: [{ name: "tlp", title: "TLP", entries: 5 }, { title: "no name" }] }),
      [{ name: "tlp", title: "TLP", entries: 5 }],
    );
    assert.deepEqual(
      unreviewedRules({
        rules: [{ path: "objects/rules/a.yaml", reason: "absent", reviewed: null }, { nope: 1 }],
      }),
      [{ path: "objects/rules/a.yaml", reason: "absent", reviewed: null }],
    );
    assert.deepEqual(explainEntries({ codes: [{ code: "vocab_unknown", meaning: "m" }, { meaning: "x" }] }), [
      { code: "vocab_unknown", meaning: "m" },
    ]);
    assert.equal(explainMarkdown({ markdown: "# vocab_unknown\n" }), "# vocab_unknown\n");
    assert.equal(explainMarkdown({ code: "x", meaning: "Means x." }), "# x\n\nMeans x.\n");
  });

  it("finds the generated docs' first page", () => {
    assert.deepEqual(docsFolders(undefined), ["docs"]);
    assert.deepEqual(docsFolders({ output: "site/docs", outputs: ["docs", 3] }), ["site/docs", "docs"]);
    assert.equal(docsIndex(["rules/a.md", "index.md", "rules/index.md"]), "index.md");
    assert.equal(docsIndex(["rules/b.md", "rules/a.md", "x.txt"]), "rules/a.md");
    assert.equal(docsIndex(["README.md", "rules/a.md"]), "README.md");
    assert.equal(docsIndex([]), undefined);
  });

  it("knows which object a file defines and the docs folder of its type", () => {
    const object = (over: Record<string, unknown>) => ({
      uuid: "00000000-0000-4000-8003-000000000003",
      type: "rule",
      name: "Splunk SPL rule",
      file_path: "/ws/rules/splunk.yaml",
      ...over,
    });
    const catalog = (...objects: Record<string, unknown>[]) =>
      ({ objects }) as unknown as Parameters<typeof docObjectAt>[0];
    assert.deepEqual(docObjectAt(catalog(object({})), "/ws/rules/splunk.yaml", "linux"), {
      uuid: "00000000-0000-4000-8003-000000000003",
      name: "Splunk SPL rule",
      scope: "rules",
    });
    assert.equal(
      docObjectAt(catalog(object({ type: "threat", file_path: "C:\\ws\\T.yaml" })), "c:/ws/t.yaml", "win32")
        ?.scope,
      "threats",
    );
    assert.equal(docObjectAt(catalog(object({})), "/ws/rules/other.yaml", "linux"), undefined);
    assert.equal(docObjectAt(catalog(object({})), "/WS/rules/splunk.yaml", "linux"), undefined);
    assert.equal(docObjectAt(catalog(object({ uuid: null })), "/ws/rules/splunk.yaml", "linux"), undefined);
    assert.equal(
      docObjectAt(catalog(object({ type: "vocab" })), "/ws/rules/splunk.yaml", "linux"),
      undefined,
    );
    assert.equal(docObjectAt(undefined, "/ws/rules/splunk.yaml", "linux"), undefined);
  });

  it("reads the UUID of the object a generated page documents, as opentide does", () => {
    // The end of a page opentide 1.1 writes (crates/opentide-compile/tests/docs_0_28/github/rules).
    const page = [
      "# Splunk SPL rule",
      "",
      "## Metadata",
      "",
      "| Field | Value |",
      "| --- | --- |",
      "| UUID | `00000000-0000-4000-8003-000000000003` |",
      "| Schema | `rule::1.0` |",
      "",
      "<!-- Generated by opentide (opentide generate docs). -->",
      "",
    ].join("\n");
    assert.equal(pageUuid(page), "00000000-0000-4000-8003-000000000003");
    assert.equal(pageUuid(page.replaceAll("\n", "\r\n")), "00000000-0000-4000-8003-000000000003");
    assert.equal(pageUuid(page.replace("## Metadata", "## Notes")), undefined, "hand-written page");
    assert.equal(pageUuid("# Index\n\n| Name | UUID |\n| x | `u` |\n"), undefined);
  });
});
