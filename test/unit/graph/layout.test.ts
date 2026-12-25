import * as assert from "node:assert/strict";

import { loadedObjects } from "../../../src/core/catalog/rows";
import {
  bounds,
  CATALOGUE_LAYERED,
  columnLimit,
  fittedLayout,
  HUGE_LAYOUT,
  LARGE_VIEW_LEAVE,
  largeView,
  layeredLayout,
  layout,
  layoutDirection,
  NODE_BOX,
  stabilize,
  wrapRanks,
} from "../../../src/features/graph/layout";
import { buildModel, type NodeKind, OBJECT_KINDS } from "../../../src/features/graph/model";
import { computeView } from "../../../src/features/graph/view";
import { document, object, sampleCatalog, syntheticCatalog, UUID } from "../catalogFixture";

describe("graph layout", () => {
  it("enters the large-view mode above 1,500 nodes and leaves it only below 1,300", () => {
    assert.equal(largeView(HUGE_LAYOUT, false), false);
    assert.equal(largeView(HUGE_LAYOUT + 1, false), true);
    assert.equal(largeView(1400, true), true, "expanding and collapsing near 1,500 keeps one canvas");
    assert.equal(largeView(LARGE_VIEW_LEAVE, true), true);
    assert.equal(largeView(LARGE_VIEW_LEAVE - 1, true), false);
    assert.equal(largeView(1400, false), false);
  });

  it("lays threats, objectives and rules out left to right", () => {
    const model = buildModel(sampleCatalog());
    const positions = layout(model.nodes, model.edges);
    const x = (id: string) => positions.get(id)?.x ?? Number.NaN;
    assert.ok(x(UUID.threat) < x(UUID.objective), "threat left of objective");
    assert.ok(x(UUID.objective) < x(UUID.rule), "objective left of rule");
    assert.ok(x(UUID.objective) < x(UUID.signal), "objective left of its signal");
    assert.ok(x(UUID.signal) < x(UUID.comsvcs), "signal left of the rule implementing it");
    assert.equal(positions.size, model.nodes.length);
  });

  it("runs a chain top to bottom where its columns do not fit, and only there", () => {
    const model = buildModel(sampleCatalog());
    const chain = new Set<string>([UUID.threat, UUID.objective, UUID.rule]);
    const nodes = model.nodes.filter((node) => chain.has(node.id));
    const edges = model.edges.filter((edge) => chain.has(edge.source) && chain.has(edge.target));
    const at = (size: { width: number; height: number }) => {
      const { positions, vertical } = fittedLayout(nodes, edges, "focus", size);
      const point = (id: string) => positions.get(id) ?? { x: Number.NaN, y: Number.NaN };
      return {
        vertical,
        threat: point(UUID.threat),
        objective: point(UUID.objective),
        rule: point(UUID.rule),
      };
    };
    const wide = at({ width: 1200, height: 700 });
    assert.equal(wide.vertical, false);
    assert.ok(wide.threat.x < wide.objective.x && wide.objective.x < wide.rule.x);
    const beside = at({ width: 540, height: 400 });
    assert.equal(beside.vertical, true, "the panel beside an editor");
    assert.ok(beside.threat.y < beside.objective.y && beside.objective.y < beside.rule.y);
    assert.equal(at({ width: 540, height: 120 }).vertical, false, "no taller than it is wide");
  });

  it("keeps a large graph, and one with fixed columns, left to right", () => {
    const large = buildModel(syntheticCatalog(400));
    const view = { width: 300, height: 900 };
    assert.equal(fittedLayout(large.nodes, large.edges, "focus", view).vertical, false);
    const small = buildModel(sampleCatalog());
    assert.ok(small.nodes.some((node) => node.kind === "technique"));
    assert.equal(fittedLayout(small.nodes, small.edges, "focus", view).vertical, false);
  });

  it("points edges the way the layers run", () => {
    assert.deepEqual(layoutDirection({ kind: "implements", source: "r", target: "o" }), ["o", "r"]);
    assert.deepEqual(layoutDirection({ kind: "covers", source: "o", target: "t" }), ["t", "o"]);
    assert.deepEqual(layoutDirection({ kind: "technique", source: "r", target: "x" }), ["r", "x"]);
    assert.deepEqual(layoutDirection({ kind: "signal", source: "o", target: "s" }), ["o", "s"]);
  });

  it("keeps the positions of nodes that stay, and moves new ones by the median shift", () => {
    const previous = new Map([
      ["a", { x: 0, y: 0 }],
      ["b", { x: 100, y: 0 }],
    ]);
    const next = new Map([
      ["a", { x: 10, y: 5 }],
      ["b", { x: 110, y: 5 }],
      ["c", { x: 60, y: 105 }],
    ]);
    assert.deepEqual(Object.fromEntries(stabilize(previous, next)), {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      c: { x: 50, y: 100 },
    });
    assert.deepEqual(Object.fromEntries(stabilize(new Map(), next)), Object.fromEntries(next));
  });

  it("redraws a changed detection_model without moving the other nodes (issue #19)", () => {
    const objects = [
      object({ uuid: "t", type: "threat", name: "T" }),
      object({ uuid: "o1", type: "objective", name: "O1" }),
      object({ uuid: "o2", type: "objective", name: "O2" }),
      object({ uuid: "r1", type: "rule", name: "R1" }),
      object({ uuid: "r2", type: "rule", name: "R2" }),
    ];
    const edge = (from: string, to: string, kind: string) => ({
      from,
      to,
      kind,
      field_path: "",
      relation: null,
      missing: false,
    });
    const options = {
      mode: "catalogue" as const,
      focus: [],
      depth: 2,
      kinds: new Set<NodeKind>(OBJECT_KINDS),
      platforms: new Set<string>(),
      statuses: new Set<string>(),
      problemsOnly: false,
    };
    const before = computeView(
      buildModel(
        document(objects, [
          edge("o1", "t", "covers"),
          edge("o2", "t", "covers"),
          edge("r1", "o1", "implements"),
          edge("r2", "o1", "implements"),
        ]),
      ),
      {},
      options,
    );
    const after = computeView(
      buildModel(
        document(objects, [
          edge("o1", "t", "covers"),
          edge("o2", "t", "covers"),
          edge("r1", "o1", "implements"),
          edge("r2", "o2", "implements"),
        ]),
      ),
      {},
      options,
    );
    const drawn = layout(before.nodes, before.edges);
    const redrawn = stabilize(drawn, layout(after.nodes, after.edges));
    assert.notDeepEqual(
      after.edges.map((e) => e.id),
      before.edges.map((e) => e.id),
      "the edge changed",
    );
    assert.deepEqual(Object.fromEntries(redrawn), Object.fromEntries(drawn), "no node moved");
  });

  it("wraps a rank with a large fan-out into columns, and moves later ranks right", () => {
    const positions = new Map<string, { x: number; y: number }>([["o", { x: 0, y: 0 }]]);
    for (let i = 0; i < 100; i += 1) positions.set(`r${i}`, { x: 200, y: i * 60 });
    positions.set("t", { x: 400, y: 0 });
    const wrapped = wrapRanks(positions);
    const limit = columnLimit(100);
    const columns = new Set([...wrapped].filter(([id]) => id.startsWith("r")).map(([, p]) => p.x));
    assert.equal(columns.size, Math.ceil(100 / limit));
    assert.equal(wrapped.get("r0")?.x, 200);
    assert.equal(wrapped.get("o")?.x, 0, "earlier ranks stay");
    assert.equal(wrapped.get("t")?.x, 400 + (columns.size - 1) * NODE_BOX.width);
    const small = new Map([["a", { x: 5, y: 1 }]]);
    assert.deepEqual(Object.fromEntries(wrapRanks(small)), { a: { x: 5, y: 1 } });
  });

  it("pads the bounding box by half a node", () => {
    assert.deepEqual(
      bounds([
        { x: 0, y: 0 },
        { x: 100, y: 50 },
      ]),
      {
        x: -NODE_BOX.width / 2,
        y: -NODE_BOX.height / 2,
        width: 100 + NODE_BOX.width,
        height: 50 + NODE_BOX.height,
      },
    );
    assert.deepEqual(bounds([]), { x: 0, y: 0, width: 0, height: 0 });
  });
});

describe("graph layout: Catalogue mode at scale", () => {
  /** syntheticCatalog plus what makes dagre slow: log sources per rule and techniques per objective. */
  function dense(total: number) {
    const catalog = syntheticCatalog(total);
    const edges = [...catalog.edges];
    for (const o of loadedObjects(catalog.objects)) {
      const n = Number(o.uuid.slice(2));
      if (o.type === "rule") {
        edges.push(linkEdge(o.uuid, `source-${n % 40}`, "logsource"));
        edges.push(linkEdge(o.uuid, `source-${(n + 7) % 40}`, "logsource"));
      }
      if (o.type === "objective")
        edges.push(linkEdge(o.uuid, `T1${String(n % 600).padStart(3, "0")}`, "technique"));
    }
    return { ...catalog, edges };
  }
  function linkEdge(from: string, to: string, kind: string) {
    return { from, to, kind, field_path: "", relation: null, missing: false };
  }
  const options = {
    mode: "catalogue" as const,
    focus: [],
    depth: 2,
    kinds: new Set<NodeKind>([...OBJECT_KINDS, "technique", "logsource", "platform"]),
    platforms: new Set<string>(),
    statuses: new Set<string>(),
    problemsOnly: false,
  };

  it("lays out 5,000 objects in Catalogue mode in well under a few seconds, layered as dagre would", () => {
    const view = computeView(buildModel(dense(5000)), {}, options);
    const started = performance.now();
    const positions = layout(view.nodes, view.edges);
    const elapsed = performance.now() - started;
    assert.equal(positions.size, view.nodes.length);
    assert.ok(elapsed < 3000, `${view.nodes.length} nodes took ${Math.round(elapsed)} ms`);
    const x = (id: string) => positions.get(id)?.x ?? Number.NaN;
    assert.ok(x("t-0") < x("o-0") && x("o-0") < x("r-0"), "threat, objective, rule, left to right");
    const seen = new Set<string>();
    for (const point of positions.values()) {
      const key = `${Math.round(point.x)},${Math.round(point.y)}`;
      assert.ok(!seen.has(key), `two nodes at ${key}`);
      seen.add(key);
    }
  });

  it("ranks a cycle without looping, and keeps children next to their parent", () => {
    const node = (id: string, kind: NodeKind = "rule") => ({ id, kind, label: id }) as never;
    const link = (source: string, target: string, kind = "signal") =>
      ({ id: `${source}-${target}`, source, target, kind }) as never;
    const positions = layeredLayout(
      [node("a"), node("b"), node("c"), node("p"), node("q"), node("p1"), node("q1")],
      [link("a", "b"), link("b", "c"), link("c", "a"), link("p", "p1"), link("q", "q1")],
    );
    assert.equal(positions.size, 7);
    const at = (id: string) => positions.get(id) ?? { x: Number.NaN, y: Number.NaN };
    assert.ok(at("a").x < at("b").x && at("b").x < at("c").x);
    assert.ok(at("p").y < at("q").y === at("p1").y < at("q1").y, "children in their parents' order");
    assert.ok(HUGE_LAYOUT >= 1000, "dagre still lays out what it does in about a second");
  });

  for (const size of [500, 1000, 2000]) {
    it(`lays out ${size} objects with their techniques, log sources and platforms in seconds, not minutes`, () => {
      const view = computeView(buildModel(dense(size)), {}, options);
      const started = performance.now();
      const positions = layout(view.nodes, view.edges);
      const elapsed = performance.now() - started;
      assert.equal(positions.size, view.nodes.length);
      assert.ok(view.nodes.some((node) => node.kind === "logsource"));
      assert.ok(
        elapsed < (size > 1000 ? 5000 : 2000),
        `${view.nodes.length} nodes took ${Math.round(elapsed)} ms`,
      );
    });
  }

  it("lays out 1,000 objects in Catalogue mode within 150 ms, and 1,400 likewise", () => {
    for (const size of [1000, 1400]) {
      const view = computeView(buildModel(dense(size)), {}, options);
      layout(view.nodes, view.edges, "catalogue"); // warm-up: JIT, not the measured case
      const started = performance.now();
      const positions = layout(view.nodes, view.edges, "catalogue");
      const elapsed = performance.now() - started;
      assert.equal(positions.size, view.nodes.length);
      assert.ok(elapsed < 150, `${size} objects (${view.nodes.length} nodes) took ${Math.round(elapsed)} ms`);
    }
  });

  it("keeps dagre for Focus mode and for small Catalogue views", () => {
    const view = computeView(buildModel(dense(500)), {}, options);
    const core = view.nodes.filter((n) => !["technique", "logsource", "platform"].includes(n.kind));
    assert.ok(core.length > CATALOGUE_LAYERED, "the 500-object view is above the Catalogue threshold");
    const same = (a: Map<string, { x: number; y: number }>, b: Map<string, { x: number; y: number }>) =>
      [...a].every(([id, p]) => b.get(id)?.x === p.x && b.get(id)?.y === p.y);
    assert.ok(!same(layout(view.nodes, view.edges, "focus"), layout(view.nodes, view.edges, "catalogue")));
    const small = computeView(buildModel(dense(100)), {}, options);
    assert.ok(same(layout(small.nodes, small.edges, "focus"), layout(small.nodes, small.edges, "catalogue")));
  });

  it("puts techniques, log sources and platforms in columns right of the objects, without overlaps", () => {
    const view = computeView(buildModel(dense(300)), {}, options);
    const positions = layout(view.nodes, view.edges);
    const kindOf = new Map(view.nodes.map((node) => [node.id, node.kind]));
    const xs = (kind: NodeKind) =>
      [...positions].filter(([id]) => kindOf.get(id) === kind).map(([, p]) => p.x);
    const rightmostObject = Math.max(...OBJECT_KINDS.flatMap(xs));
    for (const kind of ["technique", "logsource", "platform"] as const) {
      assert.ok(Math.min(...xs(kind)) > rightmostObject, `${kind} right of every object`);
    }
    assert.ok(Math.min(...xs("logsource")) > Math.max(...xs("technique")));
    const seen = new Set<string>();
    for (const point of positions.values()) {
      const key = `${Math.round(point.x)},${Math.round(point.y)}`;
      assert.ok(!seen.has(key), `two nodes at ${key}`);
      seen.add(key);
    }
  });
});
