import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunState } from "../../../src/foreman.ts";
import { finishSpec, prBody } from "../../../src/lines/ship-spec/finish.ts";
import { planWave } from "../../../src/lines/ship-spec/graph.ts";
import { outcomeComment } from "../../../src/lines/ship-spec/text.ts";
import { PR_SETTING } from "../../../src/voice.ts";
import { IN_PROGRESS, ME, PR_URL, RUN_URL, SPEC_BRANCH, SPEC_ID, payload, specWorld, uuid } from "./fakes.ts";

const state: RunState = { issueId: SPEC_ID, sessionId: payload.sessionId, todoStateId: "todo", inProgressStateId: "prog", reported: false };

async function finish(t: ReturnType<typeof specWorld>, f: Parameters<typeof finishSpec>[0], openPr: number | null = null) {
  const spec = await t.deps.linear.getTicket(SPEC_ID);
  return finishSpec(f, {
    spec, specBranch: SPEC_BRANCH, choice: { branch: SPEC_BRANCH, continueFrom: true, openPr },
    carry: { priorStateId: "todo", setAside: [] }, me: ME, state, requestedAt: payload.requestedAt,
  }, t.deps);
}
// Posted during this run unless told otherwise: the run's request was at 09:59.
const comment = (t: ReturnType<typeof specWorld>, n: number, body: string, createdAt = "2026-12-01T10:00:00.000Z") =>
  t.w.tickets[uuid(n)].comments.push({ author: "f", authorId: ME, authorUrl: null, body, createdAt });

test("prBody: the spec, one section per ticket, then Closes", () => {
  const spec = { identifier: "SPEC-1", title: "The spec" } as Parameters<typeof prBody>[0];
  assert.equal(prBody(spec, [
    { identifier: "SPEC-2", title: "Two", summary: "Did two." },
    { identifier: "SPEC-3", title: "Three", summary: "Did three." },
  ]), "Implements SPEC-1: The spec.\n\n## SPEC-2: Two\n\nDid two.\n\n## SPEC-3: Three\n\nDid three.\n\nCloses SPEC-1, SPEC-2, SPEC-3");
});

test("done: PR, In Review for the spec and merged tickets, response with the PR URL", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  for (const n of [2, 3]) {
    t.w.tickets[uuid(n)].state = IN_PROGRESS;
    comment(t, n, outcomeComment("built", `Did ${n}.`));
  }
  t.w.trailers[SPEC_BRANCH] = [uuid(2), uuid(3)];
  t.w.children = [uuid(2), uuid(3)];
  assert.equal(await finish(t, { kind: "done" }), "done");
  assert.deepEqual(t.w.calls, [
    `pr:create:${SPEC_BRANCH}`, "state:SPEC-2:rev", "state:SPEC-3:rev", "state:SPEC-1:rev", "response", "save:SPEC-1:true",
  ]);
  assert.deepEqual(t.w.prArgs, [{
    title: "The spec",
    body: "Implements SPEC-1: The spec.\n\n## SPEC-2: Ticket 2\n\nDid 2.\n\n## SPEC-3: Ticket 3\n\nDid 3.\n\nCloses SPEC-1, SPEC-2, SPEC-3",
  }]);
  assert.equal(t.last().body, `Built SPEC-2, SPEC-3.\n\n${PR_URL}`);

  // An open PR is updated; a ticket a person moved on keeps its state.
  const u = specWorld();
  u.w.tickets[SPEC_ID].state = IN_PROGRESS;
  u.w.trailers[SPEC_BRANCH] = [uuid(2)];
  u.w.children = [uuid(2)];
  assert.equal(await finish(u, { kind: "done" }, 7), "done");
  assert.deepEqual(u.w.calls, ["pr:update:7", "state:SPEC-1:rev", "response", "save:SPEC-1:true"]);
});

test("done, the PR cannot be opened: failed, spec restored", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  t.w.fail.add("create");
  assert.equal(await finish(t, { kind: "done" }), "failed");
  assert.deepEqual(t.w.calls, [`pr:create:${SPEC_BRANCH}`, "state:SPEC-1:todo", "error", "save:SPEC-1:true"]);
  assert.ok(t.last().body.startsWith("The commits were pushed, but the pull request could not be opened or updated. ") && t.last().body.includes(PR_SETTING));
  assert.ok(t.last().body.includes(`Run: ${RUN_URL}\n\nReply to try again.`));
});

test("stuck: one line per set-aside ticket, then busy and waiting, spec restored, delegate kept", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  comment(t, 2, outcomeComment("not merged", "Conflicts in a.ts."));
  t.w.tickets[uuid(4)].state = IN_PROGRESS; // set aside and busy: listed once, as set aside
  comment(t, 4, outcomeComment("failed", "The run ended with an error."));
  const children = await t.deps.linear.getChildren(SPEC_ID);
  const graph = planWave(children, { merged: new Set(), setAside: new Set([uuid(2), uuid(4)]), ours: new Set() });
  assert.equal(await finish(t, { kind: "stuck", graph }), "stuck");
  assert.deepEqual(t.w.calls, ["state:SPEC-1:todo", "elicitation", "save:SPEC-1:true"]);
  assert.equal(t.last().body,
    "SPEC-2 (not merged): Conflicts in a.ts.\nSPEC-4 (failed): The run ended with an error.\n\nWaiting: SPEC-3.\n\nReply to continue the spec.");
  assert.equal(t.w.tickets[SPEC_ID].delegateId, ME);
});

test("stuck: human and wontfix tickets are listed under their own labels", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  comment(t, 2, outcomeComment("human", "Needs a designer."));
  comment(t, 3, outcomeComment("wontfix", "Already implemented: no work is needed. Close this ticket or take it out of the spec.\n\nIt exists."));
  t.w.children = [uuid(2), uuid(3)];
  const children = await t.deps.linear.getChildren(SPEC_ID);
  const graph = planWave(children, { merged: new Set(), setAside: new Set([uuid(2), uuid(3)]), ours: new Set() });
  assert.equal(await finish(t, { kind: "stuck", graph }), "stuck");
  assert.equal(t.last().body, "SPEC-2 (human): Needs a designer.\n"
    + "SPEC-3 (wontfix): Already implemented: no work is needed. Close this ticket or take it out of the spec.\n\nIt exists.\n\n"
    + "Reply to continue the spec.");
});

test("stuck: a set-aside dependent's question from an earlier run is not shown; it waits", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  comment(t, 2, outcomeComment("question", "Which color?"));
  comment(t, 3, outcomeComment("question", "An old question."), "2026-12-01T09:00:00.000Z");
  t.w.children = [uuid(2), uuid(3)];
  const children = await t.deps.linear.getChildren(SPEC_ID);
  const graph = planWave(children, { merged: new Set(), setAside: new Set([uuid(2)]), ours: new Set() });
  assert.equal(await finish(t, { kind: "stuck", graph }), "stuck");
  assert.equal(t.last().body, "SPEC-2 (question): Which color?\n\nWaiting: SPEC-3.\n\nReply to continue the spec.");
});

test("stopped: spec restored, the delegate removed before the closing message", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  assert.equal(await finish(t, { kind: "stopped" }), "stopped");
  assert.deepEqual(t.w.calls, ["state:SPEC-1:todo", "undelegate:SPEC-1", "response", "save:SPEC-1:true"]);
  assert.equal(t.last().body, "Stopped. To start again, delegate this spec to me again.");
});

test("reporting fails: failed, not reported", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  t.w.fail.add("response");
  assert.equal(await finish(t, { kind: "stopped" }), "failed");
  assert.ok(!t.w.saved.some((s) => s.reported));
  assert.ok(t.w.logs.includes("reporting"));
});
