// scripts/real-opentide-lib.mjs: which tests opentide's release pipeline runs on its own build.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { mochaArgs, OWED, realTests, root } from "../../scripts/real-opentide-lib.mjs";

describe("the tests against a real opentide", () => {
  const files = realTests();

  it("are every unit test that reads OPENTIDE_TEST_BIN", () => {
    const named = files.map((file) => basename(file));
    for (const name of [
      "real-opentide.test.js",
      "editor-real.test.js",
      "real-runner.test.js",
      "real-cli.test.js",
    ])
      assert.ok(named.includes(name), name);
  });

  it("have an @owed one, so that neither half of them is empty", () => {
    const source = readFileSync(join(root, "test", "unit", "real-opentide.test.ts"), "utf8");
    assert.ok(source.includes(`${OWED}"`));
    assert.ok(!mochaArgs(files, { owed: true }).includes("--invert"));
    assert.ok(mochaArgs(files, { owed: false }).includes("--invert"));
  });
});
