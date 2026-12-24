import * as assert from "node:assert/strict";

import { fitLabel } from "../../../src/features/graph/labels";

/** Every character ten units wide. */
const measure = (text: string): number => [...text].length * 10;
const fit = (text: string, width: number, lines: number): string => fitLabel(text, width, lines, measure);

describe("graph labels", () => {
  it("keeps a name that fits on one line", () => {
    assert.equal(fit("Web Shell Attacks", 200, 2), "Web Shell Attacks");
    assert.equal(fit("  Web   Shell  ", 200, 2), "Web Shell", "without the spaces around it");
  });

  it("wraps on whole words, and cuts the last line it has", () => {
    assert.equal(fit("Package Manager Install Spawning", 160, 2), "Package Manager\nInstall Spawning");
    assert.equal(
      fit("Package Manager Install Spawning Children", 160, 2),
      "Package Manager\nInstall Spawnin…",
    );
    assert.equal(fit("Package Manager Install", 160, 1), "Package Manager…", "no space before the ellipsis");
  });

  it("cuts a word wider than the card", () => {
    assert.equal(fit("shai-hulud-package-manager", 100, 2), "shai-hulu…");
    assert.equal(fit("a shai-hulud-package-manager", 100, 2), "a\nshai-hulu…");
  });

  it("does not split a character in two", () => {
    assert.equal(fit("🌊🌊🌊🌊", 30, 1), "🌊🌊…");
  });

  it("never draws wider than the card", () => {
    const name = "Detect Shai-Hulud npm and PyPI Supply Chain Compromise Activity";
    for (let width = 20; width < 700; width += 10)
      for (const lines of [1, 2, 3]) {
        const drawn = fit(name, width, lines).split("\n");
        assert.ok(drawn.length <= lines);
        for (const line of drawn) assert.ok(measure(line) <= width, `${width}: ${line}`);
      }
  });
});
