import * as assert from "node:assert/strict";

import { search } from "../../../src/features/search/match";
import {
  actionNodes,
  deployTarget,
  facetNodes,
  facetToken,
  graphTarget,
  itemsOf,
  leftOut,
  nodeId,
  type PanelNode,
  panelNodes,
  resultSummary,
  Stale,
  toggleFacet,
  validatePlan,
  validateTargets,
} from "../../../src/features/search/panel";
import { parseQuery } from "../../../src/features/search/query";
import { buildIndex, type SearchItem } from "../../../src/features/search/searchIndex";
import { ROOT, sampleCatalog, UUID } from "../catalogFixture";

const NOW = Date.UTC(2026, 10, 3);
const index = buildIndex([{ folder: ROOT, status: "ready", catalog: sampleCatalog(), refreshing: false }]);
const outcomeOf = (text: string) => search(index, parseQuery(text), { now: NOW });
const nodes = (text: string, extra: Partial<Parameters<typeof panelNodes>[0]> = {}): PanelNode[] =>
  panelNodes({ text, index, outcome: outcomeOf(text), saved: [], ...extra });
const kinds = (list: readonly PanelNode[]) => list.map((node) => node.kind);
const groupOf = (list: readonly PanelNode[], type: string) =>
  list.find(
    (node): node is Extract<PanelNode, { kind: "group" }> => node.kind === "group" && node.type === type,
  );

describe("search panel: nodes", () => {
  it("lists the facets, then the results grouped by type, rules first", () => {
    const list = nodes("lsass");
    assert.deepEqual(kinds(list), ["facets", "group", "group", "group"]);
    assert.deepEqual(
      list
        .filter((node) => node.kind === "group")
        .map((node) => node.kind === "group" && `${node.label} ${node.items.length}`),
      ["Rules 2", "Objectives 1", "Signals 2"],
    );
    const rules = groupOf(list, "rule");
    assert.deepEqual(
      rules?.children.map((node) => node.kind === "result" && node.item.name),
      ["LSASS dump via comsvcs", "Suspicious LSASS Access"],
    );
  });

  it("gives each result its techniques, platforms and status, and its problems", () => {
    const list = nodes("suspicious", {
      problems: (item) => (item.uuid === UUID.rule ? { errors: 1, warnings: 2, placeholders: 0 } : undefined),
    });
    const result = groupOf(list, "rule")?.children[0];
    assert.equal(result?.kind, "result");
    if (result?.kind !== "result") return;
    assert.equal(result.description, "T1003.001, T1003 · sentinel DESIGN, defender PRODUCTION");
    assert.deepEqual(result.problems, { errors: 1, warnings: 2, placeholders: 0 });
  });

  it("counts type, platform, status and technique over the results", () => {
    const facets = facetNodes(parseQuery("type:rule"), outcomeOf("type:rule"));
    const values = Object.fromEntries(
      facets.map((facet) => [facet.key, facet.children.map((value) => `${value.value}=${value.count}`)]),
    );
    assert.deepEqual(values.type, ["rule=4"]);
    assert.deepEqual(values.platform, ["sentinel=2", "defender=1", "splunk=1"]);
    assert.deepEqual(values.status, ["PRODUCTION=3", "DESIGN=1"]);
    assert.deepEqual(values.technique, ["T1003=2", "T1003.001=2"]);
  });

  it("marks the values the query filters on, in any spelling", () => {
    const query = "type:rule platform:sentinel";
    const facets = facetNodes(parseQuery(query), outcomeOf(query));
    const active = facets.flatMap((facet) =>
      facet.children.filter((v) => v.active).map((v) => `${v.key}:${v.value}`),
    );
    assert.deepEqual(active, ["type:rule", "platform:sentinel"]);
  });

  it("lists the most frequent values of a facet and says how many more there are", () => {
    const [, platform] = facetNodes(parseQuery("type:rule"), outcomeOf("type:rule"), 1);
    assert.equal(platform?.key, "platform");
    assert.deepEqual(
      platform?.children.map((v) => v.value),
      ["sentinel"],
    );
    assert.equal(platform?.more, 2);
  });

  it("lists at most `limit` results per type, and the group still holds them all", () => {
    const rules = groupOf(nodes("type:rule", { limit: 2 }), "rule");
    assert.equal(rules?.items.length, 4);
    assert.deepEqual(kinds(rules?.children ?? []), ["result", "result", "notice"]);
    const more = rules?.children[2];
    assert.equal(more?.kind === "notice" && more.label, "2 more");
  });

  it("shows the quick search's notices without its hints", () => {
    const list = nodes("nothing-matches-this");
    assert.deepEqual(
      list.map((node) => node.kind === "notice" && `${node.icon} ${node.label}`),
      ["search-stop No detection matches"],
    );
    const unknown = nodes("foo:bar lsass");
    assert.equal(unknown[0]?.kind === "notice" && unknown[0].label, "Not a filter: foo:bar");
  });

  it("shows only the saved searches for an empty query, and marks the one shown", () => {
    const saved = [
      { name: "Sentinel rules", query: "type:rule p:sentinel" },
      { name: "lsass", query: "lsass" },
    ];
    assert.deepEqual(kinds(panelNodes({ text: "", index, saved: [] })), []);
    const empty = panelNodes({ text: " ", index, saved });
    assert.deepEqual(kinds(empty), ["savedSearches"]);
    const list = nodes("lsass", { saved });
    const section = list.at(-1);
    assert.equal(section?.kind, "savedSearches");
    if (section?.kind !== "savedSearches") return;
    assert.deepEqual(
      section.children.map((node) => node.kind === "saved" && `${node.search.name}:${node.active}`),
      ["Sentinel rules:false", "lsass:true"],
    );
  });

  it("gives every node a unique id", () => {
    const all: PanelNode[] = [];
    const walk = (list: readonly PanelNode[]) => {
      for (const node of list) {
        all.push(node);
        if ("children" in node) walk(node.children);
      }
    };
    walk(nodes("lsass", { saved: [{ name: "x", query: "lsass" }] }));
    const ids = all.map(nodeId);
    assert.equal(new Set(ids).size, ids.length);
  });

  it("sums up the result count", () => {
    assert.equal(resultSummary(outcomeOf("lsass")), "5 results");
    assert.equal(resultSummary(outcomeOf("suspicious")), "1 result");
    assert.equal(resultSummary(undefined), "");
  });
});

describe("search panel: facet toggles", () => {
  it("adds a facet value at the end", () => {
    assert.equal(toggleFacet("lsass", "platform", "sentinel"), "lsass p:sentinel");
    assert.equal(toggleFacet("", "technique", "T1003"), "t:T1003");
    assert.equal(toggleFacet("lsass  ", "type", "rule"), "lsass type:rule");
    assert.equal(facetToken("status", "in review"), 's:"in review"');
  });

  it("takes a value out in any spelling, keeping the rest and its quotes", () => {
    assert.equal(toggleFacet("lsass p:sentinel", "platform", "sentinel"), "lsass");
    assert.equal(toggleFacet("platform:Sentinel lsass p:splunk", "platform", "sentinel"), "lsass p:splunk");
    assert.equal(toggleFacet('author:"Jane Doe" s:PRODUCTION', "status", "PRODUCTION"), 'author:"Jane Doe"');
  });

  it("adds a value the query only excludes, rather than taking the exclusion out", () => {
    assert.equal(toggleFacet("-p:sentinel", "platform", "sentinel"), "-p:sentinel p:sentinel");
  });
});

describe("search panel: actions on many results", () => {
  const all = itemsOf(nodes("lsass"));
  const item = (overrides: Partial<SearchItem>): SearchItem => ({ ...all[0], ...overrides }) as SearchItem;

  it("acts on a group's results, all of them, and on each result once", () => {
    const list = nodes("type:rule", { limit: 1 });
    const rules = groupOf(list, "rule");
    assert.ok(rules);
    const first = rules.children[0];
    assert.ok(first);
    assert.equal(itemsOf([rules]).length, 4);
    assert.equal(itemsOf([rules, first]).length, 4);
    assert.equal(itemsOf([first]).length, 1);
    assert.equal(itemsOf(list.filter((node) => node.kind === "facets")).length, 0);
  });

  it("validates the results' files, per folder, each once", () => {
    const targets = validateTargets([
      ...all,
      item({ id: "other", folder: "/other", filePath: "/other/objects/rules/x.yaml" }),
    ]);
    assert.deepEqual(
      targets.map((target) => [target.folder, target.files.length]),
      [
        [ROOT, 3], // two rules and an objective; the signals are in their objective's file
        ["/other", 1],
      ],
    );
  });

  it("shows the results with a UUID in the graph of the folder most are in", () => {
    const target = graphTarget([...all, item({ id: "x", uuid: "x", folder: "/other" })]);
    assert.equal(target?.folder, ROOT);
    assert.equal(target?.uuids.length, 5);
    assert.equal(target?.otherFolders, 1);
    assert.equal(target && leftOut(target, "in the catalogue"), "Left out: 1 in other folders.");
    assert.equal(graphTarget([item({ source: "symbols" })]), undefined);
  });

  it("previews the deploy of the rules only", () => {
    const target = deployTarget(all);
    assert.deepEqual(new Set(target?.uuids), new Set([UUID.rule, UUID.comsvcs]));
    assert.equal(target?.skipped, 3);
    assert.equal(target && leftOut(target, "rules"), "Left out: 3 not rules.");
    assert.equal(deployTarget(all.filter((i) => i.type !== "rule")), undefined);
  });
});

describe("search panel: review fixes", () => {
  const batches = [
    { folder: "/a", files: ["/a/1.yaml", "/a/2.yaml"] },
    { folder: "/b", files: ["/b/3.yaml"] },
  ];

  it("validates once per file with validate --file, once per folder without it", () => {
    const perFile = validatePlan(batches, { perFile: true });
    assert.deepEqual(
      perFile.runs.map((run) => run.files),
      [["/a/1.yaml"], ["/a/2.yaml"], ["/b/3.yaml"]],
    );
    const perFolder = validatePlan(batches, { perFile: false });
    assert.deepEqual(
      perFolder.runs.map((run) => [run.folder, run.files.length]),
      [
        ["/a", 2],
        ["/b", 1],
      ],
    );
    assert.equal(perFolder.files, 3);
  });

  it("skips unsaved files and does not count them as validated", () => {
    const plan = validatePlan(batches, { perFile: false, skip: new Set(["/a/2.yaml", "/b/3.yaml"]) });
    assert.deepEqual(plan.runs, [{ folder: "/a", files: ["/a/1.yaml"] }]);
    assert.equal(plan.files, 1);
    assert.deepEqual(plan.skipped, ["/a/2.yaml", "/b/3.yaml"]);
  });

  it("acts on the nodes a context menu passes, and on every result from the view title", () => {
    const list = nodes("lsass");
    const rules = groupOf(list, "rule");
    const first = rules?.children[0];
    assert.deepEqual(actionNodes(first, [first, rules]), [first, rules]);
    assert.deepEqual(actionNodes(first, undefined), [first]);
    // The view title and the palette pass nothing: every result, not the tree's selection.
    assert.equal(actionNodes(undefined, undefined), undefined);
    assert.equal(actionNodes("x", []), undefined);
  });

  it("reads the Problems counts again after they changed, also while the query was empty", () => {
    let reads = 0;
    const counts = new Stale(() => {
      reads += 1;
      return reads;
    });
    assert.equal(counts.get(), 1);
    assert.equal(counts.get(), 1);
    counts.invalidate(); // diagnostics changed while nothing was searched
    assert.equal(counts.get(), 2);
  });
});
