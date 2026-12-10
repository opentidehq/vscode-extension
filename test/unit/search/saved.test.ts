import * as assert from "node:assert/strict";

import {
  addSaved,
  MAX_SAVED,
  parseSaved,
  removeSaved,
  suggestedName,
} from "../../../src/features/search/saved";

describe("saved searches", () => {
  it("reads what workspaceState holds, dropping what is not a saved search", () => {
    assert.deepEqual(parseSaved(undefined), []);
    assert.deepEqual(parseSaved("x"), []);
    assert.deepEqual(
      parseSaved([
        { name: " Sentinel ", query: " p:sentinel " },
        { name: "Sentinel", query: "duplicate" },
        { name: "", query: "x" },
        { name: "blank", query: "  " },
        { name: 1, query: "x" },
        null,
      ]),
      [{ name: "Sentinel", query: "p:sentinel" }],
    );
  });

  it("replaces one of the same name in place, adds others last", () => {
    const list = [
      { name: "a", query: "1" },
      { name: "b", query: "2" },
    ];
    assert.deepEqual(addSaved(list, { name: "a", query: "3" }), [
      { name: "a", query: "3" },
      { name: "b", query: "2" },
    ]);
    assert.deepEqual(addSaved(list, { name: " c ", query: " 4 " }).at(-1), { name: "c", query: "4" });
    assert.deepEqual(addSaved(list, { name: " ", query: "4" }), list);
  });

  it("keeps at most MAX_SAVED, dropping the oldest", () => {
    let list = parseSaved([]);
    for (let i = 0; i <= MAX_SAVED; i += 1) list = addSaved(list, { name: `s${i}`, query: `q${i}` });
    assert.equal(list.length, MAX_SAVED);
    assert.equal(list[0]?.name, "s1");
  });

  it("removes by name and suggests a name", () => {
    const list = [{ name: "Sentinel rules", query: "p:sentinel" }];
    assert.deepEqual(removeSaved(list, "Sentinel rules"), []);
    assert.equal(suggestedName(list, "p:sentinel "), "Sentinel rules");
    assert.equal(suggestedName(list, "lsass"), "lsass");
  });
});
