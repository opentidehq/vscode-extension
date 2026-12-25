import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { BackendError } from "../../src/core/backend/types";
import { Capabilities, cacheable } from "../../src/core/capabilities/capabilities";
import { COMMAND_CLASSES, classify, splitCommandPath } from "../../src/core/capabilities/classification";
import { CommandTree, stripGlobalOptions } from "../../src/core/capabilities/tree";
import { COMMANDS_FIXTURE, fakeRuntime } from "./helpers";

const fixture = (): unknown => JSON.parse(readFileSync(COMMANDS_FIXTURE, "utf8"));

describe("command tree (opentide 0.20.1 `--json commands`)", () => {
  const tree = CommandTree.parse(fixture());

  it("answers hasCommand for commands and for positional choices", () => {
    assert.equal(tree.version, "0.20.1");
    assert.ok(tree.hasCommand("validate"));
    assert.ok(tree.hasCommand("validate query"));
    assert.ok(tree.hasCommand(["new", "rule"]));
    assert.ok(tree.hasCommand("info coverage"), "a value of info's `section` argument");
    assert.ok(!tree.hasCommand("info catalog"), "0.20.1 has no catalogue (opentide#749)");
    assert.ok(!tree.hasCommand("serve"), "0.20.1 has no serve (opentide#750)");
    assert.ok(!tree.hasCommand(""));
  });

  it("answers hasOption for command options and global options", () => {
    assert.ok(tree.hasOption("validate", "--file"));
    assert.ok(tree.hasOption("validate", "--repo"), "a global option");
    assert.ok(!tree.hasOption("lint", "--file"), "lint --file arrives with opentide#755");
    assert.ok(!tree.hasOption("deploy", "--uuid"), "deploy --uuid arrives with opentide#753");
    assert.ok(!tree.hasOption("nope", "--file"));
  });

  it("finds the command path of an argv", () => {
    assert.deepEqual(tree.commandPathOf(["--repo", "/x", "generate", "docs", "rules", "--all"]), {
      path: "generate docs rules",
      rest: ["--all"],
    });
    assert.deepEqual(stripGlobalOptions(["--json", "--proxy=http://p", "validate"]), ["validate"]);
  });

  it("rejects a document that is not a command tree", () => {
    assert.throws(() => CommandTree.parse({ ok: true }));
  });
});

describe("command classification", () => {
  it("classifies every command of the pinned opentide (a new command fails this test)", () => {
    const tree = CommandTree.parse(fixture());
    const missing = tree.commands.map((c) => c.path).filter((p) => !Object.hasOwn(COMMAND_CLASSES, p));
    assert.deepEqual(missing, []);
  });

  it("depends on flags where the flags change what a command does", () => {
    assert.equal(classify(["validate", "--file", "x"]).class, "read-only");
    assert.equal(classify(["validate", "--fix"]).writes, true);
    assert.equal(classify(["validate", "--fix", "--dry-run"]).writes, false);
    assert.equal(classify(["validate", "query", "--live"]).contactsTenant, true);
    assert.equal(classify(["deploy", "--dry-run"]).class, "read-only");
    assert.equal(classify(["deploy"]).class, "deploys");
    // opentide 1.0.0: rewrites deployment state in the checkout, a CI step like migrate-state
    assert.equal(classify(["deploy", "replay-state", "HEAD"]).class, "deploys");
    assert.equal(classify(["share", "push"]).class, "shares");
    assert.equal(classify(["doctor", "--offline"]).contactsTenant, false);
    // opentide 1.3.0: reads a Sysdig tenant and writes its snapshot; --check writes nothing
    assert.deepEqual(
      { ...classify(["sync", "sysdig", "--tenant", "prod"]) },
      { class: "contacts-tenant", writes: true, contactsTenant: true, spawn: true },
    );
    assert.equal(classify(["sync", "sysdig", "--check"]).writes, false);
    assert.equal(classify(["sync", "sysdig", "--check"]).contactsTenant, true);
    assert.equal(
      classify(["query", "--rule", "u"]).spawn,
      true,
      "long, outward commands get a process of their own",
    );
    assert.equal(classify(["info", "catalog"]).class, "read-only");
    assert.equal(classify(["setup", "--plan"]).writes, false);
    assert.deepEqual(
      splitCommandPath(["--repo", "r", "generate", "extract", "sentinel"]).path,
      "generate extract sentinel",
    );
  });

  it("knows what `exclusions hygiene` does from its flags: --rearm deploys", () => {
    const hygiene = (...flags: string[]) => classify(["exclusions", "hygiene", ...flags]);
    assert.equal(hygiene().class, "read-only");
    assert.equal(hygiene("--rearm").class, "deploys");
    assert.equal(hygiene("--remove-expired", "--rearm").class, "deploys");
    assert.equal(hygiene("--unused=30d").class, "contacts-tenant");
    assert.equal(hygiene("--unused", "30d").writes, false);
    assert.equal(hygiene("--unused", "30d", "--remove-expired").writes, true);
    assert.equal(hygiene("--forget", "splunk/prod/1").class, "writes-workspace");
    assert.equal(hygiene("--output", "report.md").writes, true);
  });

  it("treats an unknown command as a writer that gets no credentials", () => {
    const unknown = classify(["frobnicate"]);
    assert.equal(unknown.unclassified, true);
    assert.equal(unknown.writes, true);
    assert.equal(unknown.contactsTenant, false);
  });

  it("asks registered classifiers first", () => {
    const answer = { class: "read-only", writes: false, contactsTenant: false, spawn: false } as const;
    assert.equal(
      classify(["frobnicate"], [(_path, rest) => (rest[0] === "frobnicate" ? answer : undefined)]).class,
      "read-only",
    );
  });
});

describe("capabilities", () => {
  it("reads `commands` once per version and caches it", async () => {
    const stored = new Map<string, unknown>();
    let fetches = 0;
    const capabilities = new Capabilities({
      runtime: async () => undefined,
      fetch: async () => {
        fetches++;
        return fixture();
      },
      cache: { read: async (v) => stored.get(v), write: async (v, d) => void stored.set(v, d) },
      log: () => {},
    });
    const runtime = fakeRuntime({ version: "0.20.1" });
    await capabilities.load(runtime);
    assert.ok(capabilities.hasCommand("validate"));
    assert.ok(!capabilities.hasCommand("info catalog"));
    await capabilities.load({ ...runtime });
    assert.equal(fetches, 1, "the second load of the same version reads the cache");
    assert.ok(stored.has("0.20.1"));
    await capabilities.refresh();
    assert.equal(fetches, 2);
  });

  it("has no tree for a restricted or editor-only runtime, and never fetches one", async () => {
    let fetches = 0;
    const capabilities = new Capabilities({
      runtime: async () => undefined,
      fetch: async () => {
        fetches++;
        return fixture();
      },
      cache: { read: async () => undefined, write: async () => {} },
      log: () => {},
    });
    assert.equal(await capabilities.load(fakeRuntime({ restricted: true })), undefined);
    assert.equal(await capabilities.load(fakeRuntime({ kind: "opentide-lsp" })), undefined);
    assert.equal(fetches, 0);
    assert.ok(!capabilities.hasCommand("validate"));
  });

  it("loads the tree for the first command of a window that started no runtime", async () => {
    // An empty folder: nothing calls `load`, and setup would say that opentide has no `setup`.
    let fetches = 0;
    let resolved = 0;
    const runtime = fakeRuntime({ version: "0.20.1" });
    const capabilities = new Capabilities({
      runtime: async () => {
        resolved++;
        return runtime;
      },
      fetch: async () => {
        fetches++;
        return fixture();
      },
      cache: { read: async () => undefined, write: async () => {} },
      log: () => {},
    });
    assert.equal(resolved, 0, "nothing is resolved before a command asks");
    const [first, second] = await Promise.all([capabilities.ready(), capabilities.ready()]);
    assert.ok(first?.hasCommand("validate"));
    assert.equal(second, first);
    assert.equal(await capabilities.ready(), first);
    assert.deepEqual([resolved, fetches], [1, 1]);
  });

  it("reads the tree once when a command and the start of the runtime ask together", async () => {
    let fetches = 0;
    const runtime = fakeRuntime({ version: "0.20.1" });
    const capabilities = new Capabilities({
      runtime: async () => runtime,
      fetch: async () => {
        fetches++;
        return fixture();
      },
      cache: { read: async () => undefined, write: async () => {} },
      log: () => {},
    });
    const command = capabilities.ready();
    const started = capabilities.load(runtime);
    assert.ok((await command)?.hasCommand("validate"));
    assert.equal(await started, await command);
    assert.equal(fetches, 1);
  });

  it("does not cache development versions on disk", () => {
    assert.ok(cacheable("0.20.1"));
    assert.ok(!cacheable("0.21.0.dev3"));
    assert.ok(!cacheable("0.21.0+g1234"));
  });
});

describe("reading the command tree again after a failed read", () => {
  const failing = () =>
    new BackendError("bad-output", "commands printed no JSON document (exit 1)", "Traceback…\nOSError: busy");
  const make = (answers: (() => unknown)[], logs: string[]) => {
    let calls = 0;
    const capabilities = new Capabilities({
      runtime: async () => undefined,
      fetch: async () => {
        const answer = answers[Math.min(calls, answers.length - 1)];
        calls += 1;
        return answer?.();
      },
      cache: { read: async () => undefined, write: async () => {} },
      log: (level, message) => logs.push(`${level}: ${message}`),
      retryDelayMs: 10,
    });
    return { capabilities, calls: () => calls };
  };

  it("tries once more, and has the tree when the second read answers", async () => {
    const logs: string[] = [];
    const { capabilities, calls } = make(
      [
        () => {
          throw failing();
        },
        () => fixture(),
      ],
      logs,
    );
    const tree = await capabilities.load(fakeRuntime({ version: "0.20.1.dev1" }));
    assert.ok(tree, "a tree after the retry");
    assert.equal(calls(), 2);
    assert.match(logs[0] ?? "", /exit 1\); stderr: Traceback…\nOSError: busy; trying again$/);
    assert.ok(capabilities.hasCommand(["validate"]));
  });

  it("gives up after the second failure, saying what opentide printed both times", async () => {
    const logs: string[] = [];
    const { capabilities, calls } = make(
      [
        () => {
          throw failing();
        },
      ],
      logs,
    );
    assert.equal(await capabilities.load(fakeRuntime({ version: "0.20.1.dev1" })), undefined);
    assert.equal(calls(), 2);
    assert.equal(logs.filter((line) => line.includes("stderr: Traceback")).length, 2);
    assert.ok(!(logs[1] ?? "").includes("trying again"));
  });

  it("does not read again for a runtime that is no longer the current one", async () => {
    const logs: string[] = [];
    const { capabilities, calls } = make(
      [
        () => {
          throw failing();
        },
        () => fixture(),
      ],
      logs,
    );
    const first = capabilities.load(fakeRuntime({ version: "0.20.1.dev1" }));
    void capabilities.load(undefined);
    assert.equal(await first, undefined);
    assert.equal(calls(), 1, "the runtime changed while it waited: no second read");
  });
});
