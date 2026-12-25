import * as assert from "node:assert/strict";

import { sameData } from "../../src/core/util/same";

describe("sameData", () => {
  it("tells whether two JSON values hold the same data", () => {
    const value = () => ({ a: [1, { b: null }], c: "x", d: {} });
    assert.ok(sameData(value(), value()));
    assert.ok(sameData({ a: undefined, b: 1 }, { b: 1 }));
    assert.ok(sameData({ b: 1 }, { a: undefined, b: 1 }));
    for (const other of [
      { ...value(), c: "y" },
      { ...value(), e: 1 },
      { ...value(), a: [1] },
      { ...value(), a: [1, { b: 0 }] },
      { ...value(), a: { 0: 1, 1: { b: null } } },
      { a: value().a, c: "x" },
      { ...value(), d: null },
      null,
      [],
    ]) {
      assert.ok(!sameData(value(), other), JSON.stringify(other));
      assert.ok(!sameData(other, value()), JSON.stringify(other));
    }
  });
});
