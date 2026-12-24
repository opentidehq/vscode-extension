import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import { setContext } from "../../../src/features/sidebar/contextKeys";

describe("sidebar: when-clause keys", () => {
  it("sends a key when its value changed, and only then", () => {
    const sent: unknown[][] = [];
    const commands = vscode.commands as { executeCommand: unknown };
    const original = commands.executeCommand;
    commands.executeCommand = async (...args: unknown[]) => void sent.push(args);
    try {
      setContext("opentide.test.key", false);
      setContext("opentide.test.key", false);
      setContext("opentide.test.other", false);
      setContext("opentide.test.key", true);
      setContext("opentide.test.key", undefined);
      setContext("opentide.test.key", undefined);
    } finally {
      commands.executeCommand = original;
    }
    assert.deepEqual(sent, [
      ["setContext", "opentide.test.key", false],
      ["setContext", "opentide.test.other", false],
      ["setContext", "opentide.test.key", true],
      ["setContext", "opentide.test.key", undefined],
    ]);
  });
});
