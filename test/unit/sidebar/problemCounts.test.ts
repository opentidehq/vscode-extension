import * as assert from "node:assert/strict";

import type { ProblemCount } from "../../../src/features/sidebar/catalogue";
import { ProblemCounts } from "../../../src/features/sidebar/problemCounts";

describe("sidebar: problem counts", () => {
  it("counts a file when it is asked for, and again only when an event names it", () => {
    const problems = new Map<string, ProblemCount>([["/ws/a.yaml", { errors: 1, warnings: 0 }]]);
    const read: string[] = [];
    const counts = new ProblemCounts(
      (file) => file.toLowerCase(),
      (file) => {
        read.push(file);
        return problems.get(file.toLowerCase()) ?? { errors: 0, warnings: 0 };
      },
    );
    // Nobody asked for a file, so nothing shows its problems: a first run that names thousands counts none.
    assert.deepEqual([...counts.changed(["/ws/a.yaml", "/ws/b.yaml"])], []);
    assert.deepEqual(read, []);
    assert.deepEqual(counts.of("/ws/A.yaml"), { errors: 1, warnings: 0 });
    counts.of("/ws/a.yaml");
    assert.equal(read.length, 1);
    // Named, and the same: nothing to draw again.
    assert.deepEqual([...counts.changed(["/ws/a.yaml"])], []);
    problems.set("/ws/a.yaml", { errors: 1, warnings: 2 });
    assert.deepEqual([...counts.changed(["/ws/a.yaml", "/ws/b.yaml"])], ["/ws/a.yaml"]);
    assert.deepEqual(counts.of("/ws/a.yaml"), { errors: 1, warnings: 2 });
  });
});
