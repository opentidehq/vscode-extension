#!/usr/bin/env node
// What this repository has to change before it can take the opentide in OPENTIDE_TEST_BIN and the assets that
// pins.json names. Nothing here is a defect of opentide.
//   OPENTIDE_TEST_BIN=<opentide> npm run test:owed
// opentide's release pipeline runs it on each build and reports a failure without holding the release
// (docs/PACKAGING.md, "What a new opentide asks of this repository").
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { root, runRealTests } from "./real-opentide-lib.mjs";

const node = (...args) => spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" }).status === 0;

const checks = [
  {
    owes: "a class for each new command, in `src/core/capabilities/classification.ts`",
    ok: () => runRealTests({ owed: true }) === 0,
  },
  {
    owes: "`npm run manifest`, and a language in `contrib/core.json` for a new grammar",
    ok: () => node("scripts/manifest.mjs", "--check"),
  },
  {
    owes: "a smaller package, or a larger `vsix` budget in `pins.json`",
    ok: () => node("scripts/package.mjs"),
  },
];

const owed = checks.filter(({ ok }) => !ok()).map(({ owes }) => `- ${owes}`);
const report =
  owed.length === 0
    ? "opentidehq/vscode-extension takes this opentide as it is."
    : `opentidehq/vscode-extension owes this opentide:\n\n${owed.join("\n")}`;
console.log(`\n${report}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
process.exitCode = owed.length === 0 ? 0 : 1;
