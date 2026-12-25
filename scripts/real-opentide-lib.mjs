// The tests that run a real opentide (OPENTIDE_TEST_BIN), for scripts/test-opentide.mjs and scripts/owed.mjs.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** In the title of a test that fails when this repository, not opentide, has to change (docs/PACKAGING.md). */
export const OWED = "@owed";

/** The compiled tests against a real opentide or the pinned engine: `*real*.test.js`. */
export function realTests(dir = join(root, "out", "test", "unit")) {
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((file) => /real[^/\\]*\.test\.js$/.test(file))
    .map((file) => join(dir, file))
    .sort();
}

/**
 * mocha's arguments: without .mocharc.json, whose `spec` would add every other test. `owed` picks the tests
 * with the tag, else those without it. `--fail-zero`: a tag or a file name that moved runs nothing, and fails.
 */
export function mochaArgs(files, { owed }) {
  return [
    "--no-config",
    "--require",
    "out/test/stubs/register.js",
    "--timeout",
    "20000",
    "--fail-zero",
    "--grep",
    OWED,
    ...(owed ? [] : ["--invert"]),
    ...files,
  ];
}

/** Runs opentide in `cwd`, and throws with what it said when it fails. */
function opentide(bin, cwd, args) {
  const run = spawnSync(bin, args, { cwd, encoding: "utf8" });
  if (run.status !== 0)
    throw new Error(
      `opentide ${args.join(" ")} failed (${run.status ?? run.error}):\n${run.stdout}${run.stderr}`,
    );
}

/** A workspace with an objective and a rule, in a temporary folder. */
export function createWorkspace(bin) {
  const dir = mkdtempSync(join(tmpdir(), "opentide-ws-"));
  const platforms = ["--platform", "sentinel", "--platform", "splunk"];
  opentide(bin, dir, ["setup", "--name", "ci", ...platforms, "--ci", "none", "--yes"]);
  opentide(bin, dir, ["--json", "new", "objective", "--name", "Detect LSASS access"]);
  opentide(bin, dir, ["--json", "new", "rule", "--name", "Suspicious LSASS access", ...platforms]);
  return dir;
}

/** Runs the tests against OPENTIDE_TEST_BIN, which they would skip without. Returns mocha's exit code. */
export function runRealTests({ owed }) {
  const bin = process.env.OPENTIDE_TEST_BIN;
  if (!bin || !existsSync(bin))
    throw new Error(`OPENTIDE_TEST_BIN names no opentide executable: ${JSON.stringify(bin)}`);
  const given = process.env.OPENTIDE_TEST_WORKSPACE;
  const workspace = given || createWorkspace(bin);
  try {
    const mocha = createRequire(import.meta.url).resolve("mocha/bin/mocha.js");
    const run = spawnSync(process.execPath, [mocha, ...mochaArgs(realTests(), { owed })], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, OPENTIDE_TEST_WORKSPACE: workspace },
    });
    return run.status ?? 1;
  } finally {
    if (!given) rmSync(workspace, { recursive: true, force: true });
  }
}
