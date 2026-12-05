import { test } from "node:test";
import assert from "node:assert/strict";
import { createWatch } from "../src/watch.ts";

const MIN = 60_000;

function world(stopped = false) {
  let time = 0;
  const timers = new Set<{ ms: number; next: number; fn: () => void }>();
  const posted: string[] = [];
  const w = createWatch({
    progress: {
      checkIn: (minutes) => { posted.push(`checkIn ${minutes}`); },
      quiet: () => { posted.push("quiet"); },
      report: () => { posted.push("report"); },
    },
    isStopped: async () => stopped,
    now: () => time,
    every: (ms, fn) => { const t = { ms, next: time + ms, fn }; timers.add(t); return () => { timers.delete(t); }; },
    log: () => {},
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
  const run = (limitMs: number, ms: number) => w.watch("b", "p", limitMs, async ({ signal }) => {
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

test("watch: asks for a check-in every minute with the minutes so far, then quiets the live line and reports", async () => {
  const t = world();
  assert.deepEqual(await t.run(60 * MIN, 3 * MIN), { aborted: false });
  assert.deepEqual(t.posted, ["checkIn 1", "checkIn 2", "checkIn 3", "quiet", "report"]);
});
