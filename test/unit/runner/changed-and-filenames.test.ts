// "Validate Changed Queries on Tenants…" and "Fix Filenames…" (#40): the gates, the platforms offered, the
// renames shown first and what `lint --fix` reports back. Documents follow opentide's `info` and `lint --json`.
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { CommandTree } from "../../../src/core/capabilities/tree";
import {
  changedLiveArgv,
  filenameRenames,
  fixFilenamesArgv,
  liveValidationPlatforms,
  renameOutcome,
  supportsChangedLive,
  supportsFixFilenames,
} from "../../../src/features/runner/bespoke";
import { COMMANDS_FIXTURE } from "../helpers";

const fixture = JSON.parse(readFileSync(COMMANDS_FIXTURE, "utf8")) as {
  commands: { path: string; options: { flags: string[] }[] }[];
};

/** The fixture's tree, with `flag` added to (or removed from) `path`. */
function treeWith(path: string, flag: string, add: boolean): CommandTree {
  const document = structuredClone(fixture);
  const command = document.commands.find((c) => c.path === path);
  assert.ok(command, path);
  command.options = add
    ? [...command.options, { ...command.options[0], flags: [flag] }]
    : command.options.filter((option) => !option.flags.includes(flag));
  return CommandTree.parse(document);
}

const mismatch = (path: string, expected: string, extra: Record<string, unknown> = {}) => ({
  check: "filenames",
  severity: "warning",
  path,
  yaml_line: null,
  uuid: "5b6c…",
  expected,
  message: `Filename '${path.split("/").pop()}' does not match slugify(name)='x'`,
  code: "filename_mismatch",
  field_path: [],
  explain: "opentide explain filename_mismatch",
  ...extra,
});

describe("validate changed queries on tenants (#40)", () => {
  it("needs validate query --changed, --live and --platform", () => {
    assert.ok(supportsChangedLive(CommandTree.parse(fixture)));
    assert.ok(!supportsChangedLive(treeWith("validate query", "--changed", false)));
    assert.ok(!supportsChangedLive(treeWith("validate query", "--live", false)));
  });

  it("offers the enabled platforms whose tenants can check a query", () => {
    const info = {
      platforms: [
        { name: "sentinel", enabled: true, can_validate: true },
        { name: "crowdstrike", enabled: true, can_validate: false },
        { name: "splunk", enabled: false, can_validate: true },
        { name: "elastic", enabled: true },
        { name: "graylog", enabled: true, can_validate: true, tenants: [] },
        { name: "datadog", enabled: true, can_validate: true, tenants: [{ name: "prod" }] },
        { enabled: true },
      ],
    };
    // graylog has no tenant to check on; elastic's opentide lists no tenants, so it is offered.
    assert.deepEqual(liveValidationPlatforms(info), ["sentinel", "elastic", "datadog"]);
    assert.deepEqual(liveValidationPlatforms({}), []);
    assert.deepEqual(liveValidationPlatforms(null), []);
  });

  it("checks one platform's tenants, as --live requires", () => {
    assert.deepEqual(changedLiveArgv("sentinel"), [
      "validate",
      "query",
      "--changed",
      "--live",
      "--platform",
      "sentinel",
    ]);
  });
});

describe("fix filenames (#40)", () => {
  it("needs lint --fix and lint --file", () => {
    // opentide 0.20.1's lint has --fix but not --file (opentide#755).
    assert.ok(!supportsFixFilenames(CommandTree.parse(fixture)));
    assert.ok(supportsFixFilenames(treeWith("lint", "--file", true)));
    assert.ok(!supportsFixFilenames(treeWith("lint", "--fix", false)));
  });

  it("shows the renames lint --fix would make, from lint's findings", () => {
    const document = {
      findings: [
        mismatch("objects/rules/b.yaml", "objects/rules/beta.yaml"),
        mismatch("objects/rules/a.debug.yaml", "objects/rules/alpha.debug.yaml"),
        mismatch("objects/rules/b.yaml", "objects/rules/beta.yaml"),
        // Another check, a finding without a target, one already renamed: none is a rename to show.
        { check: "placeholders", code: "placeholder", path: "objects/rules/c.yaml" },
        { ...mismatch("objects/rules/d.yaml", ""), expected: undefined },
        mismatch("objects/rules/e.yaml", "objects/rules/e.yaml"),
        mismatch("objects/rules/f2.yaml", "objects/rules/f2.yaml", {
          fixed: true,
          from: "objects/rules/f.yaml",
        }),
      ],
    };
    assert.deepEqual(filenameRenames(document), [
      { from: "objects/rules/a.debug.yaml", to: "objects/rules/alpha.debug.yaml" },
      { from: "objects/rules/b.yaml", to: "objects/rules/beta.yaml" },
    ]);
    assert.deepEqual(filenameRenames({ findings: "none" }), []);
    assert.deepEqual(filenameRenames(undefined), []);
  });

  it("renames only the files kept, through lint --fix --file", () => {
    assert.deepEqual(
      fixFilenamesArgv([
        { from: "objects/rules/a b.yaml", to: "objects/rules/ab.yaml" },
        { from: "objects/threats/t.yaml", to: "objects/threats/threat.yaml" },
      ]),
      ["lint", "--fix", "--file", "objects/rules/a b.yaml", "--file", "objects/threats/t.yaml"],
    );
  });

  it("reads what lint --fix renamed and what it left", () => {
    const document = {
      findings: [
        mismatch("objects/rules/beta.yaml", "objects/rules/beta.yaml", {
          fixed: true,
          from: "objects/rules/b.yaml",
        }),
        mismatch("objects/rules/c.yaml", "objects/rules/gamma.yaml", {
          fixed: false,
          message:
            "Filename 'c.yaml' does not match slugify(name)='gamma'; --fix skipped because objects/rules/gamma.yaml exists",
        }),
        { check: "placeholders", code: "placeholder", path: "objects/rules/c.yaml", fixed: false },
      ],
    };
    const outcome = renameOutcome(document);
    assert.deepEqual(outcome.renamed, [{ from: "objects/rules/b.yaml", to: "objects/rules/beta.yaml" }]);
    assert.equal(outcome.skipped.length, 1);
    assert.equal(outcome.skipped[0]?.path, "objects/rules/c.yaml");
    assert.match(outcome.skipped[0]?.message ?? "", /skipped because objects\/rules\/gamma\.yaml exists/);
  });
});
