import * as assert from "node:assert/strict";

import { spoken } from "../../src/core/spoken";

describe("what a screen reader says for a tree row", () => {
  it("is the row's name and description, not its tooltip", () => {
    const row = { label: "Not sent", description: "6", tooltip: "Rules this plan leaves out, and why." };
    assert.deepEqual(
      spoken<typeof row & { accessibilityInformation?: { label: string } }>(row).accessibilityInformation,
      {
        label: "Not sent, 6",
      },
    );
  });

  it("is left to VS Code without a plain tooltip, and to the view that chose its words", () => {
    const plain: { label: string; accessibilityInformation?: { label: string } } = { label: "Facets" };
    assert.equal(spoken(plain).accessibilityInformation, undefined);
    const own = { label: "a", tooltip: "t", accessibilityInformation: { label: "a, 3 results" } };
    assert.equal(spoken(own).accessibilityInformation.label, "a, 3 results");
  });
});
