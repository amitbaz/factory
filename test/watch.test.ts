import { test } from "node:test";
import assert from "node:assert/strict";
import { stillWorking } from "../src/voice.ts";
import { createWatch } from "../src/watch.ts";

const MIN = 60_000;

function world(stopped = false) {
  let time = 0;
  const timers = new Set<{ ms: number; next: number; fn: () => void }>();
  const posted: { type: string; body: string; ephemeral?: boolean }[] = [];
  const w = createWatch({
    linear: { postActivity: async (_s, a) => { posted.push(a as typeof posted[number]); } },
    sessionId: "s1",
    isStopped: async () => stopped,
    now: () => time,
    every: (ms, fn) => { const t = { ms, next: time + ms, fn }; timers.add(t); return () => { timers.delete(t); }; },
    log: () => {},
    setup: "the setup",
    progressPrefix: "ABC-2: ",
  });
  const advance = async (ms: number) => {
    const end = time + ms;
    while (time < end) {
      time += MIN;
      for (const t of [...timers]) if (t.next <= time) { t.next += t.ms; t.fn(); }
      await new Promise((r) => setImmediate(r));
    }
  };
  // The agent runs until its signal aborts or `ms` passes, then returns "ok".
  const run = (limitMs: number, ms: number) => w.watch("b", "p", limitMs, async ({ signal, setup }) => {
    assert.equal(setup, "the setup");
    await advance(ms);
    return { aborted: signal.aborted };
  });
  return { w, posted, run, timers };
}

test("watch: the limit aborts the signal", async () => {
  const t = world();
  await assert.rejects(t.run(5 * MIN, 6 * MIN));
  assert.equal(t.w.wasStopped(), false);
  assert.equal(t.timers.size, 0);
});

test("watch: a stop aborts the signal and wasStopped() is true", async () => {
  const t = world(true);
  await assert.rejects(t.run(60 * MIN, 2 * MIN));
  assert.equal(t.w.wasStopped(), true);
});

test("watch: progress after 9 minutes is an ephemeral thought with the prefix", async () => {
  const t = world();
  assert.deepEqual(await t.run(60 * MIN, 10 * MIN), { aborted: false });
  assert.deepEqual(t.posted, [{ type: "thought", body: `ABC-2: ${stillWorking(9)}`, ephemeral: true }]);
});
