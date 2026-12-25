import * as assert from "node:assert/strict";

import { PullHold } from "../../src/core/services/pullHold";
import { type CancellationToken, CancellationTokenSource } from "../../src/core/util/cancellation";
import { sleep } from "./helpers";

/** A hold with a server that answers at once (or as `answer` says), and how often it was asked. */
function asked(hold: PullHold, answer: (token: CancellationToken) => Promise<string> = async () => "answer") {
  const state = { times: 0 };
  const pull = (token: CancellationToken = new CancellationTokenSource().token) =>
    hold.pull(
      token,
      (inner) => {
        state.times += 1;
        return answer(inner);
      },
      "nothing",
    );
  return { state, pull };
}

const settled = async (promise: Promise<unknown>): Promise<boolean> =>
  Promise.race([promise.then(() => true), sleep(20).then(() => false)]);

describe("the held question for the problems of closed files", () => {
  it("asks at once the first time, then holds until something changes", async () => {
    const hold = new PullHold(true);
    const { state, pull } = asked(hold);
    assert.equal(await pull(), "answer");
    const second = pull();
    assert.equal(await settled(second), false);
    assert.equal(state.times, 1);
    hold.changed();
    assert.equal(await second, "answer");
    assert.equal(state.times, 2);
  });

  it("does not hold after a change that came while the last question was being answered", async () => {
    const hold = new PullHold(true);
    let during = () => hold.changed();
    const { state, pull } = asked(hold, async () => {
      during();
      return "answer";
    });
    await pull();
    during = () => undefined;
    // The server may have answered before it knew of the change: asked again now, not after the limit.
    assert.equal(await settled(pull()), true);
    assert.equal(state.times, 2);
    const third = pull();
    assert.equal(await settled(third), false);
    hold.changed();
    await third;
  });

  it("asks when the limit is over, for a change nobody announced", async () => {
    const hold = new PullHold(true, 40);
    const { state, pull } = asked(hold);
    await pull();
    const started = performance.now();
    await pull();
    assert.equal(state.times, 2);
    assert.ok(performance.now() - started >= 30);
  });

  it("does not hold after a question that failed or was cancelled, nor after a restart", async () => {
    const hold = new PullHold(true);
    let fails = true;
    const { state, pull } = asked(hold, async () => {
      if (fails) throw new Error("the server is gone");
      return "answer";
    });
    await assert.rejects(pull(), /the server is gone/);
    fails = false;
    assert.equal(await settled(pull()), true);
    // The client gives up on a held question: it was not sent, and the next one is.
    const source = new CancellationTokenSource();
    const held = pull(source.token);
    source.cancel();
    assert.equal(await held, "nothing");
    assert.equal(state.times, 2);
    assert.equal(await settled(pull()), true);
    assert.equal(state.times, 3);
    const waiting = pull();
    hold.restarted();
    assert.equal(await settled(waiting), true);
  });

  it("takes back a question the server holds when a setting changes, and lets the client ask again", async () => {
    // A server that holds the question itself: this one adds no hold of its own.
    const hold = new PullHold(false);
    let tokenSeen: CancellationToken | undefined;
    const { state, pull } = asked(
      hold,
      (token) =>
        new Promise((_resolve, reject) => {
          tokenSeen = token;
          token.onCancellationRequested(() => reject(new Error("cancelled")));
        }),
    );
    const held = pull();
    assert.equal(await settled(held), false);
    hold.askAgain();
    assert.equal(tokenSeen?.isCancellationRequested, true);
    assert.equal(await held, "nothing");
    void pull();
    assert.equal(state.times, 2);
    // Cancelled by the client itself: its error is the client's to handle.
    const source = new CancellationTokenSource();
    const own = pull(source.token);
    source.cancel();
    await assert.rejects(own, /cancelled/);
  });

  it("never holds for a server that holds the question itself", async () => {
    const { state, pull } = asked(new PullHold(false));
    await pull();
    assert.equal(await settled(pull()), true);
    assert.equal(state.times, 2);
  });
});
