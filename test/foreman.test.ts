import { test } from "node:test";
import assert from "node:assert/strict";
import {
  leaveInProgress, payloadSchema, selectLine, sessionStopped, startOrder, workflowNote,
} from "../src/foreman.ts";
import { WORKFLOW_NOTE, WORKFLOW_NOTE_TOO_LARGE } from "../src/voice.ts";
import { DONE, IN_PROGRESS, SPEC_BRANCH, SPEC_ID, payload as specPayload, specWorld } from "./lines/ship-spec/fakes.ts";

const UUID1 = "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a01";
const UUID2 = "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02";

test("selectLine: Tier 1 routes spec continuations and open sub-issues to ship-spec, else ship-ticket", () => {
  assert.equal(selectLine({ isSpecContinuation: false, hasOpenChildren: false }), "ship-ticket");
  assert.equal(selectLine({ isSpecContinuation: false, hasOpenChildren: true }), "ship-spec");
  assert.equal(selectLine({ isSpecContinuation: true, hasOpenChildren: false }), "ship-spec");
  assert.equal(selectLine({ isSpecContinuation: true, hasOpenChildren: true }), "ship-spec");
});

test("payloadSchema: validates base fields and optional UUID-only spec carry", () => {
  const base = { issueId: UUID1, issueIdentifier: "ENG-1", sessionId: UUID2, requestedAt: "2026-12-01T10:00:00.000Z" };
  assert.equal(payloadSchema.safeParse(base).success, true);
  assert.equal(payloadSchema.safeParse({ ...base, spec: { priorStateId: UUID1, setAside: [UUID2] } }).success, true);
  assert.equal(payloadSchema.safeParse({ ...base, spec: { priorStateId: "todo", setAside: [] } }).success, false);
});

test("sessionStopped: only stops or dismissals strictly after requestedAt count", () => {
  const req = "2026-12-01T10:00:00.000Z";
  assert.equal(sessionStopped({ stopRequestedAt: null, dismissedAt: null }, req), false);
  assert.equal(sessionStopped({ stopRequestedAt: "2026-12-01T09:59:59.000Z", dismissedAt: null }, req), false);
  assert.equal(sessionStopped({ stopRequestedAt: req, dismissedAt: null }, req), false);
  assert.equal(sessionStopped({ stopRequestedAt: "2026-12-01T10:00:01.000Z", dismissedAt: null }, req), true);
  assert.equal(sessionStopped({ stopRequestedAt: null, dismissedAt: "2026-12-01T10:00:01.000Z" }, req), true);
});

test("leaveInProgress: moves ticket only when still in inProgressStateId", async () => {
  const moves: string[] = [];
  const linear = {
    getTicket: async () => ({ state: { id: "prog" } }) as never,
    setState: async (_id: string, to: string) => { moves.push(to); },
  };
  await leaveInProgress(linear, { issueId: "i1", inProgressStateId: null }, "todo");
  assert.deepEqual(moves, []);
  await leaveInProgress(linear, { issueId: "i1", inProgressStateId: "other" }, "todo");
  assert.deepEqual(moves, []);
  await leaveInProgress(linear, { issueId: "i1", inProgressStateId: "prog" }, "todo");
  assert.deepEqual(moves, ["todo"]);
});

test("workflowNote: formats fenced diff, escapes backticks, and caps oversized patches", async () => {
  assert.equal(await workflowNote({ workflowPatch: async () => null }, "b", () => {}), "");
  const note = await workflowNote({ workflowPatch: async () => "```ts\n+x\n" }, "b", () => {});
  assert.ok(note.startsWith(`${WORKFLOW_NOTE}\n\n`));
  assert.match(note, /````diff\n```ts\n\+x\n\n````$/);
  const huge = await workflowNote({ workflowPatch: async () => "x".repeat(30_001) }, "b", () => {});
  assert.equal(huge, WORKFLOW_NOTE_TOO_LARGE);
});

test("startOrder: routes single ticket to ship-ticket, fresh spec to ship-spec reusing children, and continuation directly to ship-spec", async () => {
  // 1. Single ticket (all children Done) -> mode: "ticket"
  const single = specWorld();
  for (const id of single.w.children) single.w.tickets[id].state = DONE;
  let reads = 0;
  const origGetChildren = single.deps.linear.getChildren;
  single.deps.linear.getChildren = async (id) => { reads++; return origGetChildren(id); };
  assert.deepEqual(await startOrder(specPayload, single.deps), { mode: "ticket", result: "done" });
  assert.equal(reads, 1);

  // 2. Fresh spec -> mode: "wave", getChildren called once across startOrder + startSpecWave
  const fresh = specWorld();
  let specReads = 0;
  const origFreshChildren = fresh.deps.linear.getChildren;
  fresh.deps.linear.getChildren = async (id) => { specReads++; return origFreshChildren(id); };
  const waveRes = await startOrder(specPayload, fresh.deps);
  assert.equal(waveRes.mode, "wave");
  assert.equal(specReads, 1);

  // 3. Wave continuation (payload.spec set) -> skips startOrder pre-fetch, calls getChildren once inside startSpecWave
  const cont = specWorld();
  cont.w.tickets[SPEC_ID].state = IN_PROGRESS;
  cont.w.remote.add(SPEC_BRANCH);
  let contReads = 0;
  const origContChildren = cont.deps.linear.getChildren;
  cont.deps.linear.getChildren = async (id) => { contReads++; return origContChildren(id); };
  const contRes = await startOrder({ ...specPayload, spec: { priorStateId: "todo", setAside: [] } }, cont.deps);
  assert.equal(contRes.mode, "wave");
  assert.equal(contReads, 1);
});
