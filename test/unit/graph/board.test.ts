import * as assert from "node:assert/strict";

import { boardLayout, ROW, TITLE, undetected } from "../../../src/features/graph/board";
import type { GraphEdge, GraphNode, NodeKind } from "../../../src/features/graph/model";

function node(id: string, kind: NodeKind, tactic?: [string, number]): GraphNode {
  return {
    id,
    kind,
    label: id,
    platforms: [],
    techniques: [],
    ...(tactic ? { tactic: { name: tactic[0], order: tactic[1] } } : {}),
  };
}

const ACCESS: [string, number] = ["Initial Access", 2];
const IMPACT: [string, number] = ["Impact", 13];

/** A catalogue like the public library's: a few tactics hold most of it. */
function catalogue(): GraphNode[] {
  const sizes: [string, number][] = [
    ["Reconnaissance", 6],
    ["Resource Development", 3],
    ["Initial Access", 118],
    ["Execution", 46],
    ["Persistence", 34],
    ["Stealth", 25],
    ["Impact", 4],
  ];
  return sizes.flatMap(([name, count], order) =>
    Array.from({ length: count }, (_, i) => node(`${name} ${i}`, "threat", [name, order])),
  );
}

describe("graph board", () => {
  it("puts each object on the card of its tactic, in the order an attack runs", () => {
    const { groups } = boardLayout([
      node("late", "threat", IMPACT),
      node("actor", "actor"),
      node("loose", "threat"),
      node("early", "threat", ACCESS),
    ]);
    assert.deepEqual(
      groups.map((group) => group.titles.at(-1)),
      ["Initial Access", "Impact", "Actors", "No ATT&CK tactic"],
    );
  });

  it("lists rules first, then what they detect, by name", () => {
    const { positions } = boardLayout(
      [
        node("threat b", "threat", ACCESS),
        node("threat a", "threat", ACCESS),
        node("objective", "objective", ACCESS),
        node("signal", "signal", ACCESS),
        node("rule", "rule", ACCESS),
      ],
      0.1,
    );
    const order = [...positions].sort(([, a], [, b]) => a.x - b.x || a.y - b.y).map(([id]) => id);
    assert.deepEqual(order, ["rule", "signal", "objective", "threat a", "threat b"]);
  });

  it("keeps every row on its card, below the title, and cards apart", () => {
    const nodes = catalogue();
    for (const aspect of [0.5, 1, 1.4, 3]) {
      const { positions, groups } = boardLayout(nodes, aspect);
      assert.equal(positions.size, nodes.length);
      for (const item of nodes) {
        const at = positions.get(item.id);
        const card = groups.find((group) => group.id === `group:${item.tactic?.name}`);
        assert.ok(at && card);
        assert.ok(Math.abs(at.x - card.x) + ROW.width / 2 <= card.width / 2, `${item.id}: across`);
        assert.ok(at.y + ROW.height / 2 <= card.y + card.height / 2, `${item.id}: above the bottom`);
        assert.ok(at.y - ROW.height / 2 >= card.y - card.height / 2 + TITLE, `${item.id}: under the title`);
      }
      assert.equal(new Set([...positions.values()].map(({ x, y }) => `${x} ${y}`)).size, nodes.length);
      groups.forEach((a, i) => {
        for (const b of groups.slice(i + 1))
          assert.ok(
            Math.abs(a.x - b.x) >= (a.width + b.width) / 2 ||
              Math.abs(a.y - b.y) >= (a.height + b.height) / 2,
            `${a.id} and ${b.id} at ${aspect}`,
          );
      });
    }
  });

  it("takes the shape of its canvas, and fills most of it", () => {
    for (const aspect of [0.6, 1, 1.4, 2]) {
      const { groups } = boardLayout(catalogue(), aspect);
      const width = Math.max(...groups.map((g) => g.x + g.width / 2));
      const height = Math.max(...groups.map((g) => g.y + g.height / 2));
      const canvas = Math.max(width, height * aspect) * Math.max(height, width / aspect);
      const rows = groups.reduce((sum, g) => sum + g.width * g.height, 0);
      assert.ok(rows / canvas > 0.6, `${Math.round((100 * rows) / canvas)} % at ${aspect}`);
    }
  });

  it("titles a card with what is covered, shorter where it is narrow", () => {
    const nodes = [node("r", "rule", ACCESS), node("a", "threat", ACCESS), node("b", "threat", ACCESS)];
    const [card] = boardLayout(nodes, 1, new Set(["b"])).groups;
    assert.deepEqual(card?.titles, [
      "Initial Access  ·  1 rule  ·  1 of 2 threats covered by a rule",
      "Initial Access  3",
      "Initial Access",
    ]);
  });

  it("is empty for no objects, and safe with no canvas yet", () => {
    assert.deepEqual(boardLayout([]).groups, []);
    for (const aspect of [0, Number.NaN, Number.POSITIVE_INFINITY])
      assert.equal(boardLayout(catalogue(), aspect).positions.size, 236);
  });

  it("lays out 5,000 objects without being noticed", () => {
    const nodes = Array.from({ length: 5000 }, (_, i) =>
      node(`n${i}`, "threat", [`Tactic ${i % 14}`, i % 14]),
    );
    const started = performance.now();
    assert.equal(boardLayout(nodes).positions.size, 5000);
    assert.ok(performance.now() - started < 500);
  });
});

describe("threats no rule detects", () => {
  const edge = (source: string, target: string, kind: GraphEdge["kind"]): GraphEdge => ({
    id: `${source}>${target}`,
    source,
    target,
    kind,
    relation: null,
    fieldPath: "",
    missing: false,
  });

  it("counts a rule on the objective, or on one of its signals", () => {
    const nodes = [
      node("rule 1", "rule"),
      node("rule 2", "rule"),
      node("objective 1", "objective"),
      node("objective 2", "objective"),
      node("objective 3", "objective"),
      node("signal", "signal"),
      node("by objective", "threat"),
      node("by signal", "threat"),
      node("objective only", "threat"),
      node("nothing", "threat"),
    ];
    const edges = [
      edge("rule 1", "objective 1", "implements"),
      edge("objective 1", "by objective", "covers"),
      edge("rule 2", "signal", "implements"),
      edge("objective 2", "signal", "signal"),
      edge("objective 2", "by signal", "covers"),
      edge("objective 3", "objective only", "covers"),
    ];
    assert.deepEqual([...undetected(nodes, edges)].sort(), ["nothing", "objective only"]);
  });
});
