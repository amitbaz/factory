import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, type RunState } from "../src/foreman.ts";
import type { Ticket } from "../src/linear.ts";
import { runEnded } from "../src/voice.ts";

const payload = { issueId: "issue", issueIdentifier: "ABC-1", sessionId: "session", requestedAt: "2026-12-01T10:00:00.000Z" };
const state: RunState = { issueId: "issue", sessionId: "session", todoStateId: "todo", inProgressStateId: "prog", reported: false };

async function go(s: RunState | null, current = "prog", failRead = false) {
  const calls: string[] = [];
  const run = cleanup(s, payload, {
    runUrl: "https://run",
    linear: {
      getTicket: async () => {
        if (failRead) throw new Error("x");
        return { state: { id: current } } as Ticket;
      },
      setState: async (_id, stateId) => { calls.push(`state:${stateId}`); },
      postActivity: async (id, a) => { calls.push(`${id}:${a.type}`); assert.equal(a.body, runEnded("https://run")); },
    },
  });
  return { calls, run };
}

test("reported: nothing", async () => {
  const { calls, run } = await go({ ...state, reported: true });
  await run;
  assert.deepEqual(calls, []);
});
test("In Progress: Todo + error", async () => {
  const { calls, run } = await go(state);
  await run;
  assert.deepEqual(calls, ["state:todo", "session:error"]);
});
test("state file missing: error only", async () => {
  const { calls, run } = await go(null);
  await run;
  assert.deepEqual(calls, ["session:error"]);
});
test("ticket moved by a person: error only", async () => {
  const { calls, run } = await go(state, "done");
  await run;
  assert.deepEqual(calls, ["session:error"]);
});
test("no In Progress state in the team: error only", async () => {
  const { calls, run } = await go({ ...state, inProgressStateId: null });
  await run;
  assert.deepEqual(calls, ["session:error"]);
});
test("restoring fails: the error is still posted, and cleanup fails", async () => {
  const { calls, run } = await go(state, "prog", true);
  await assert.rejects(run);
  assert.deepEqual(calls, ["session:error"]);
});
test("quiet (a builder's ticket): restored, nothing posted", async () => {
  const { calls, run } = await go({ ...state, quiet: true });
  await run;
  assert.deepEqual(calls, ["state:todo"]);
});
