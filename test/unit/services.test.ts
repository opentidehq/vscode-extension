// The small vscode-free services: activity log, credentials, folders, feature host, status text.
import * as assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";

import { ACTIVITY_LIMIT, ActivityLog } from "../../src/core/activity";
import type { RunRecord } from "../../src/core/backend/backend";
import { CredentialStore } from "../../src/core/credentials";
import { defineFeature } from "../../src/core/feature";
import { activateFeatures, activationSummary } from "../../src/core/featureHost";
import {
  isFamilyFile,
  isObjectFile,
  isOpentideFolder,
  objectFolders,
  objectsOnlyByCase,
  readTomlTable,
} from "../../src/core/folders";
import { runtimeOrigin } from "../../src/core/runtime/types";
import {
  menuSections,
  problemsText,
  serveText,
  statusLabel,
  statusText,
  sumCounts,
} from "../../src/core/statusText";
import { editorOnlyText, unavailableActions } from "../../src/core/unavailable";
import { fakeRuntime } from "./helpers";

const record = (id: number, status: RunRecord["status"], extra: Partial<RunRecord> = {}): RunRecord => ({
  id,
  folder: "/r",
  argv: ["validate"],
  argvDisplay: "opentide --json validate",
  startedAt: id,
  status,
  classification: { class: "read-only", writes: false, contactsTenant: false, spawn: false },
  ...extra,
});

describe("activity log", () => {
  it("keeps the last 50 runs, newest first, updating a run when it ends", () => {
    const log = new ActivityLog();
    log.record(record(1, "running"));
    log.record(record(1, "failed", { exitCode: 1, failureCode: "schema", durationMs: 12 }));
    assert.equal(log.list().length, 1);
    assert.deepEqual(
      {
        status: log.list()[0]?.status,
        exitCode: log.list()[0]?.exitCode,
        failureCode: log.list()[0]?.failureCode,
      },
      { status: "failed", exitCode: 1, failureCode: "schema" },
    );
    for (let id = 2; id <= 60; id++) log.record(record(id, "ok"));
    assert.equal(log.list().length, ACTIVITY_LIMIT);
    assert.equal(log.list()[0]?.id, 60);
  });
});

describe("credential store", () => {
  const secrets = () => {
    const map = new Map<string, string>();
    return {
      map,
      get: async (k: string) => map.get(k),
      store: async (k: string, v: string) => void map.set(k, v),
      delete: async (k: string) => void map.delete(k),
    };
  };

  it("keeps credentials per folder, by variable name, and lists names without values", async () => {
    const storage = secrets();
    const store = new CredentialStore(storage);
    await store.set("/a", "AZURE_CLIENT_SECRET", "one");
    await store.set("/b", "AZURE_CLIENT_SECRET", "two");
    assert.deepEqual(await store.env("/a"), { AZURE_CLIENT_SECRET: "one" });
    assert.deepEqual(await store.env("/b"), { AZURE_CLIENT_SECRET: "two" });
    assert.deepEqual(await store.names("/a"), ["AZURE_CLIENT_SECRET"]);
    await store.delete("/a", "AZURE_CLIENT_SECRET");
    assert.deepEqual(await store.env("/a"), {});
    assert.ok(![...storage.map.keys()].some((key) => key.includes("/a")), "folder paths are hashed in keys");
    await assert.rejects(store.set("/a", "not a name", "x"));
  });

  it("keeps a variable named `index` apart from the index of names", async () => {
    const store = new CredentialStore(secrets());
    await store.set("/ws", "A", "alpha");
    await store.set("/ws", "index", "hunter2-secret");
    assert.deepEqual(await store.env("/ws"), { A: "alpha", index: "hunter2-secret" });
    await store.delete("/ws", "index");
    assert.deepEqual(await store.names("/ws"), ["A"]);
    assert.deepEqual(await store.env("/ws"), { A: "alpha" });
  });
});

describe("credential store: values stored before they had a namespace", () => {
  const legacy = () => {
    const map = new Map<string, string>();
    const storage = {
      map,
      get: async (k: string) => map.get(k),
      store: async (k: string, v: string) => void map.set(k, v),
      delete: async (k: string) => void map.delete(k),
    };
    return { map, storage };
  };

  it("does not list an old `$index` whose value the index overwrote, so it is asked for again", async () => {
    const { map, storage } = legacy();
    const store = new CredentialStore(storage);
    await store.set("/ws", "A", "alpha");
    const prefix = [...map.keys()][0]?.replace(/\.var\.A$/, "") ?? "";
    // The old scheme: `set("index", v)` stored v at <prefix>.index, then the index over it.
    map.set(`${prefix}.index`, JSON.stringify(["A", "index"]));
    assert.deepEqual(await store.names("/ws"), ["A"], "no value: not shown as stored");
    assert.deepEqual(await store.env("/ws"), { A: "alpha" });
    await store.set("/ws", "index", "new-value");
    assert.deepEqual(await store.names("/ws"), ["A", "index"]);
    assert.deepEqual(await store.env("/ws"), { A: "alpha", index: "new-value" });
  });

  it("drops a value's old-scheme key when it is stored again", async () => {
    const { map, storage } = legacy();
    const store = new CredentialStore(storage);
    await store.set("/ws", "A", "alpha");
    const prefix = [...map.keys()][0]?.replace(/\.var\.A$/, "") ?? "";
    map.set(`${prefix}.TOKEN`, "old");
    map.set(`${prefix}.index`, JSON.stringify(["A", "TOKEN"]));
    assert.equal(await store.get("/ws", "TOKEN"), "old", "still read");
    await store.set("/ws", "TOKEN", "new");
    assert.equal(map.has(`${prefix}.TOKEN`), false);
    assert.equal(await store.get("/ws", "TOKEN"), "new");
    assert.ok(map.has(`${prefix}.index`), "the index stays");
  });
});

describe("opentide folders", () => {
  it("is a folder with .opentide/ or objects/", () => {
    const root = mkdtempSync(path.join(tmpdir(), "otide-f-"));
    assert.ok(!isOpentideFolder(root));
    mkdirSync(path.join(root, "objects"));
    assert.ok(isOpentideFolder(root));
  });

  it("is not a CoreTIDE folder's Objects/, also where the filesystem ignores case", () => {
    const coretide = [
      { name: "Objects", directory: true },
      { name: "Configurations", directory: true },
    ];
    assert.ok(!isOpentideFolder("/repo", () => coretide));
    assert.ok(isOpentideFolder("/repo", () => [...coretide, { name: ".opentide", directory: true }]));
    assert.ok(
      !isOpentideFolder("/repo", () => [{ name: "objects", directory: false }]),
      "a file named objects",
    );
  });

  it("reads the object folders from paths.toml, as opentide does", () => {
    assert.deepEqual(objectFolders(undefined), {
      threat: "objects/threats/",
      objective: "objects/objectives/",
      rule: "objects/rules/",
    });
    const toml = `objects = ["threat"]\n[paths.opentide]\nroot = ".opentide/"\n\n[paths.objects]\nrule = "detections/rules"  # custom\nthreat = './intel/'\nsnippet_file = "x"\n`;
    assert.deepEqual(objectFolders(toml), {
      threat: "intel/",
      objective: "objects/objectives/",
      rule: "detections/rules/",
    });
    assert.deepEqual(readTomlTable(`[paths]\nobjects.rule = "r/"\n`, ["paths", "objects"]), { rule: "r/" });
    assert.deepEqual(
      readTomlTable(`[paths]\nobjects = { rule = "r/", threat = "t/" }\n`, ["paths", "objects"]),
      { rule: "r/", threat: "t/" },
    );
    assert.deepEqual(objectFolders("not = [valid"), objectFolders(undefined));
  });

  it("knows an object file: YAML under objects/ or a paths.toml folder; Cargo.toml and others are not", () => {
    const folders = objectFolders(`[paths.objects]\nrule = "detections/rules/"\n`);
    assert.ok(isObjectFile("/r", "/r/objects/rules/a.yaml", folders));
    assert.ok(isObjectFile("/r", "/r/detections/rules/a.yml", folders));
    assert.ok(!isObjectFile("/r", "/r/detections/other/a.yaml", folders));
    assert.ok(!isObjectFile("/r", "/r/objects/rules/notes.md", folders));
    assert.ok(!isObjectFile("/r", "/elsewhere/objects/a.yaml", folders));
  });

  it("knows a file validate --file and lint --file accept: directly in a family folder", () => {
    const defaults = objectFolders(undefined);
    assert.ok(isFamilyFile("/r", "/r/objects/rules/a.yaml", defaults));
    assert.ok(isFamilyFile("/r", "/r/objects/threats/t.yml", defaults));
    assert.ok(!isFamilyFile("/r", "/r/objects/rules/sub/a.yaml", defaults), "a subfolder fails lint --file");
    assert.ok(!isFamilyFile("/r", "/r/objects/a.yaml", defaults));
    assert.ok(!isFamilyFile("/r", "/r/objects/rules/notes.md", defaults));
    const custom = objectFolders(`[paths.objects]\nrule = "detections/rules/"\n`);
    assert.ok(isFamilyFile("/r", "/r/detections/rules/a.yaml", custom));
    assert.ok(!isFamilyFile("/r", "/r/detections/rules/x/a.yaml", custom));
  });

  it("knows a file the objects/ glob matches only without case (CoreTIDE's Objects/)", () => {
    assert.ok(objectsOnlyByCase("/repo/Objects/Rules/a.yaml"));
    assert.ok(objectsOnlyByCase("C:\\repo\\OBJECTS\\a.yml"));
    assert.ok(!objectsOnlyByCase("/repo/objects/rules/a.yaml"));
    assert.ok(
      !objectsOnlyByCase("/Objects/repo/objects/rules/a.yaml"),
      "one folder spelled objects is enough",
    );
    assert.ok(!objectsOnlyByCase("/repo/detections/a.yaml"));
    assert.ok(!objectsOnlyByCase("/repo/Objects.yaml"), "only folders count");
  });
});

describe("feature host", () => {
  it("activates every feature, isolating one that throws", async () => {
    const errors: string[] = [];
    const activated: string[] = [];
    const subscriptions: { dispose(): void }[] = [];
    const outcomes = await activateFeatures(
      [
        defineFeature({ id: "good", activate: () => void activated.push("good") }),
        defineFeature({
          id: "bad",
          activate: () => {
            throw new Error("boom");
          },
        }),
        defineFeature({ id: "async-bad", activate: async () => Promise.reject(new Error("later")) }),
        defineFeature({ id: "disposable", activate: () => ({ dispose: () => {} }) }),
        defineFeature({ id: "good", activate: () => void activated.push("dup") }),
      ],
      {
        subscriptions: subscriptions as never,
        log: { info: () => {}, error: (m) => void errors.push(String(m)) },
      },
    );
    assert.deepEqual(activated, ["good"]);
    assert.deepEqual(
      outcomes.map((o) => [o.id, o.ok]),
      [
        ["good", true],
        ["bad", false],
        ["async-bad", false],
        ["disposable", true],
        ["good", false],
      ],
    );
    assert.equal(subscriptions.length, 1);
    assert.ok(errors.some((e) => e.includes("feature bad failed to activate") && e.includes("boom")));
  });
});

describe("status text", () => {
  it("says opentide, and more only when there is something to act on: a pin mismatch, or no opentide", () => {
    const runtime = fakeRuntime({ version: "0.21.0" });
    const counts = sumCounts([
      { errors: 1, warnings: 2 },
      { errors: 1, warnings: 3 },
    ]);
    assert.equal(
      statusText({ runtime, resolving: false, pin: undefined, counts, trusted: true }),
      // VS Code counts the problems itself, beside it.
      "$(shield) opentide",
    );
    assert.equal(
      statusText({
        runtime,
        resolving: false,
        pin: { version: "0.20.1", source: "uv.lock" },
        counts: sumCounts([]),
        trusted: true,
      }),
      "$(shield) opentide 0.21.0 · repo pins 0.20.1",
    );
    assert.equal(
      statusText({ runtime: undefined, resolving: false, pin: undefined, counts, trusted: true }),
      "$(error) opentide is not running",
    );
  });
});

describe("status text: where the opentide in use comes from", () => {
  it("is in plain words in the tooltip and the label, not in the status bar", () => {
    const wasi = fakeRuntime({
      tier: 4,
      source: "wasi",
      version: "1.0.0-rc.3",
      wasi: { module: "/x/opentide.wasm", launcher: "/x/launcher.cjs" },
    });
    const model = {
      runtime: wasi,
      resolving: false,
      pin: undefined,
      counts: { errors: 0, warnings: 0 },
      trusted: true,
    };
    assert.equal(statusText(model), "$(shield) opentide");
    assert.equal(statusText({ ...model, serve: true }), "$(shield) opentide");
    assert.equal(statusLabel(model), "opentide 1.0.0-rc.3, bundled with the extension");
    // An opentide of the user's says which one it is.
    const native = fakeRuntime({ version: "0.21.0", source: "venv" });
    assert.equal(statusLabel({ ...model, runtime: native }), "opentide 0.21.0, from the workspace's .venv");
    for (const source of [
      "setting",
      "interpreter-setting",
      "path",
      "python",
      "uv",
      "wasi",
      "engine",
    ] as const)
      assert.doesNotMatch(runtimeOrigin(fakeRuntime({ source })), /tier|WASI/i);
  });
});

describe("status item: the engine (WASM)", () => {
  const engine = fakeRuntime({ tier: 4, source: "engine", kind: "engine", version: "0.10.0" });
  const counts = { errors: 1, warnings: 0 };

  it("reads 'opentide engine (WASM): editor features only', and says there is no backend", () => {
    const model = { runtime: engine, resolving: false, pin: undefined, counts, trusted: true };
    assert.equal(statusText(model), "$(shield) opentide engine (WASM): editor features only");
    assert.equal(statusLabel(model), "opentide engine (WASM): editor features only, engine 0.10.0, 1 error");
    assert.match(serveText(model), /need opentide/);
    assert.match(serveText({ ...model, trusted: false }), /Restricted Mode/);
    // A repository pin is about opentide, which the engine is not.
    assert.equal(
      statusText({
        ...model,
        counts: { errors: 0, warnings: 0 },
        pin: { version: "0.20.1", source: "uv.lock" },
      }),
      "$(shield) opentide engine (WASM): editor features only",
    );
  });

  it("says why a command cannot run, with the way out", () => {
    assert.match(
      editorOnlyText(engine, "this command"),
      /^The opentide engine \(WASM\) runs editor features only: this command needs opentide\. Install opentide/,
    );
    assert.match(
      editorOnlyText(fakeRuntime({ kind: "opentide-lsp" }), "setup"),
      /opentide\.path names opentide-lsp.*setup needs opentide/,
    );
    assert.deepEqual(unavailableActions("editor-only"), ["Install opentide", "Switch Runtime…"]);
    assert.deepEqual(unavailableActions("no-runtime"), ["Install opentide", "Switch Runtime…"]);
    assert.deepEqual(unavailableActions("untrusted"), []);
  });
});

describe("status item: one clear opentide item", () => {
  const runtime = fakeRuntime({ version: "0.21.0" });
  const counts = { errors: 2, warnings: 5 };

  it("says the version, its origin and the problems to screen readers", () => {
    const model = { runtime, resolving: false, pin: undefined, counts, trusted: true, serve: true };
    assert.equal(statusText(model), "$(shield) opentide");
    assert.equal(
      statusLabel(model),
      `opentide 0.21.0, ${runtimeOrigin(model.runtime)}, 2 errors, 5 warnings`,
    );
    assert.equal(
      statusLabel({
        ...model,
        serve: false,
        counts: { errors: 0, warnings: 0 },
        pin: { version: "0.20.1", source: "uv.lock" },
      }),
      `opentide 0.21.0, ${runtimeOrigin(model.runtime)}, the repository pins 0.20.1`,
    );
    assert.equal(statusLabel({ ...model, runtime: undefined, resolving: true }), "opentide: starting");
    assert.equal(serveText(model), "Warm backend: `opentide serve` answers commands");
    assert.equal(serveText({ ...model, serve: false }), "Backend: one opentide process per command");
    assert.match(serveText({ ...model, trusted: false }), /Restricted Mode/);
  });

  it("counts problems in words", () => {
    assert.equal(problemsText({ errors: 0, warnings: 0 }), "No problems");
    assert.equal(problemsText({ errors: 1, warnings: 0 }), "1 error");
    assert.equal(problemsText({ errors: 2, warnings: 1 }), "2 errors, 1 warning");
  });

  it("orders the menu in sections by what people come for, without what cannot run", () => {
    const sections = menuSections([
      { label: "Switch runtime", order: 120 },
      { label: "Run command", order: 90 },
      { label: "Show output", order: 110 },
      { label: "Graph", order: 40 },
      { label: "Show problems", order: 20 },
      { label: "Health checks", order: 100, when: () => false },
      { label: "Validate", order: 10, when: () => true },
      { label: "New rule" },
    ]);
    assert.deepEqual(
      sections.map((s) => [s.label, s.items.map((i) => i.label)]),
      [
        ["Write and check", ["New rule", "Validate", "Show problems"]],
        ["Explore", ["Graph"]],
        ["Query and deploy", ["Run command"]],
        ["opentide", ["Show output", "Switch runtime"]],
      ],
    );
    assert.deepEqual(
      menuSections([{ label: "x", order: 100 }]).map((s) => s.label),
      ["opentide"],
    );
  });
});

describe("feature activation summary", () => {
  const outcome = (id: string, ms: number, ok = true) => ({ id, ok, ms, at: 0 });

  it("says how many activated in how long, with the slowest three", () => {
    const text = activationSummary(
      [
        outcome("sidebar", 40),
        outcome("graph", 22),
        outcome("matrix", 9),
        outcome("agents", 3),
        outcome("x", 1),
      ],
      83,
    );
    assert.equal(text, "features: 5 activated in 83 ms (slowest: sidebar 40 ms, graph 22 ms, matrix 9 ms)");
  });

  it("counts a failed feature apart and leaves it out of the slowest", () => {
    const text = activationSummary([outcome("a", 5), outcome("bad", 900, false)], 12);
    assert.equal(text, "features: 1 activated in 12 ms (slowest: a 5 ms); 1 failed");
  });

  it("has nothing to list for no features", () => {
    assert.equal(activationSummary([], 0), "features: 0 activated in 0 ms");
  });

  it("times each feature's own activate, not the time until it settled (the ones after it do not count)", async () => {
    const busy = (ms: number): void => {
      const until = performance.now() + ms;
      while (performance.now() < until);
    };
    const outcomes = await activateFeatures(
      [
        defineFeature({ id: "slow", activate: () => busy(40) }),
        defineFeature({ id: "quick", activate: () => undefined }),
        defineFeature({ id: "slow-too", activate: () => busy(40) }),
      ],
      { subscriptions: [], log: { info: () => {}, error: () => {} } },
    );
    const ms = Object.fromEntries(outcomes.map((o) => [o.id, o.ms]));
    assert.ok((ms.slow ?? 0) >= 35 && (ms.slow ?? 0) < 75, `slow ${ms.slow}`);
    assert.ok((ms.quick ?? 99) < 20, `quick ${ms.quick}: it ran before the third, so it must not include it`);
    assert.ok((ms["slow-too"] ?? 0) >= 35 && (ms["slow-too"] ?? 0) < 75, `slow-too ${ms["slow-too"]}`);
  });

  it("takes each feature's CPU time from the clock it is given, over the same stretch as its wall time", async () => {
    // A fake clock: each feature's activate spends 7 ms of "CPU" (the quick one none).
    let cpu = 100;
    const outcomes = await activateFeatures(
      [
        defineFeature({ id: "busy", activate: () => void (cpu += 7) }),
        defineFeature({ id: "quick", activate: () => undefined }),
      ],
      { subscriptions: [], log: { info: () => {}, error: () => {} } },
      () => cpu,
    );
    assert.deepEqual(
      outcomes.map((o) => [o.id, o.cpuMs]),
      [
        ["busy", 7],
        ["quick", 0],
      ],
    );
    for (const o of outcomes)
      assert.ok(o.at > 0 && o.at <= performance.now(), `${o.id} starts on the timeline`);
    const [plain] = await activateFeatures([defineFeature({ id: "x", activate: () => undefined })], {
      subscriptions: [],
      log: { info: () => {}, error: () => {} },
    });
    assert.equal(plain?.cpuMs, undefined, "no clock, no CPU time (production)");
  });

  it("is logged at debug level by activateFeatures, when the log has it", async () => {
    const lines: string[] = [];
    await activateFeatures([defineFeature({ id: "one", activate: () => undefined })], {
      subscriptions: [],
      log: { info: () => {}, error: () => {}, debug: (m: string) => void lines.push(m) },
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? "", /^features: 1 activated in \d+ ms \(slowest: one \d+ ms\)$/);
  });
});
