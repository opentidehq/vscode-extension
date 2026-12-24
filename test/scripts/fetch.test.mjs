import { strict as assert } from "node:assert";

import { fetchRetrying } from "../../scripts/fetch-lib.mjs";

/** Answers each call with the next of `answers`: a status, or an Error to throw. */
function server(...answers) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const answer = answers[calls.length];
    calls.push([url, options]);
    if (answer instanceof Error) throw answer;
    return { status: answer, ok: answer < 400 };
  };
  return { calls, fetchImpl, waits: [0, 0, 0] };
}

describe("scripts/fetch-lib.mjs", () => {
  it("asks again after a 503, a 429 and a dropped connection", async () => {
    const s = server(503, 429, new Error("reset"), 200);
    const response = await fetchRetrying("https://x.test/a", { redirect: "follow" }, s);
    assert.equal(response.status, 200);
    assert.deepEqual(
      s.calls,
      Array.from({ length: 4 }, () => ["https://x.test/a", { redirect: "follow" }]),
    );
  });
  it("does not ask again for a file that is not there", async () => {
    const s = server(404, 200);
    assert.equal((await fetchRetrying("https://x.test/a", {}, s)).status, 404);
    assert.equal(s.calls.length, 1);
  });
  it("gives up after four tries, with the last answer", async () => {
    const s = server(503, 503, 503, 502, 200);
    assert.equal((await fetchRetrying("https://x.test/a", {}, s)).status, 502);
    const broken = server(...Array.from({ length: 4 }, () => new Error("reset")));
    await assert.rejects(fetchRetrying("https://x.test/a", {}, broken), /reset/);
  });
});
