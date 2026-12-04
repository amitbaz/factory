import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunState } from "../../../src/foreman.ts";
import { finishSpec, prBody } from "../../../src/lines/ship-spec/finish.ts";
import { leadSentence } from "../../../src/pr-body.ts";
import { planWave } from "../../../src/lines/ship-spec/graph.ts";
import { outcomeComment } from "../../../src/lines/ship-spec/text.ts";
import { FAILED, PR_SETTING, STOPPED_SPEC, WONTFIX_TEXT, failure, specBuilt, specStuck } from "../../../src/voice.ts";
import { IN_PROGRESS, ME, PR_URL, RUN_URL, SPEC_BRANCH, SPEC_ID, payload, specRef, specWorld, uuid } from "./fakes.ts";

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

test("leadSentence: the first non-empty line without its markdown prefix", () => {
  assert.equal(leadSentence("\n## Done\n\nmore"), "Done");
  assert.equal(leadSentence("Fixed it.\n\n**What changed**\n- a\n\n+++ Details\nx\n+++"), "Fixed it.");
  assert.equal(leadSentence("  > - * Quoted item\nnext"), "Quoted item");
  assert.equal(leadSentence(""), "");
  assert.equal(leadSentence("\n  \n"), "");
  assert.equal(leadSentence("**Built the thing**"), "Built the thing");
  assert.equal(leadSentence("---\nFixed it."), "Fixed it.");
  assert.equal(leadSentence("+++ Details\nx\n+++"), "");
  assert.equal(leadSentence(">>> Details\nx\n>>>\nAfter the fold."), "After the fold.");
  assert.equal(leadSentence("+++ Details\nx\n+++\n\nAfter the fold."), "After the fold.");
});

test("prBody: each ticket's section holds only its lead sentence", () => {
  const spec = { identifier: "SPEC-1", title: "The spec" } as Parameters<typeof prBody>[0];
  const body = prBody(spec, [{ identifier: "SPEC-2", title: "Two", summary: "Fixed it.\n\n**What changed**\n- a\n\n+++ Details\nx\n+++" }]);
  assert.equal(body, "Implements SPEC-1: The spec.\n\n## SPEC-2: Two\n\nFixed it.\n\nCloses SPEC-1, SPEC-2");
  assert.ok(!body.includes("+++"));
});

test("done: a ticket whose built comment has the old header still gives its lead sentence to the PR", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  t.w.tickets[uuid(2)].state = IN_PROGRESS;
  comment(t, 2, "**Factory: built**\n\nFixed it.\n\n+++ Details\nx\n+++");
  t.w.trailers[SPEC_BRANCH] = [uuid(2)];
  t.w.children = [uuid(2)];
  assert.equal(await finish(t, { kind: "done" }), "done");
  assert.equal(t.w.prArgs[0].body, "Implements SPEC-1: The spec.\n\n## SPEC-2: Ticket 2\n\nFixed it.\n\nCloses SPEC-1, SPEC-2");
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
  assert.equal(t.last().body, specBuilt([specRef(2), specRef(3)], PR_URL, ""));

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
  assert.equal(t.last().body, failure(`${FAILED.prFailed} ${PR_SETTING}`, RUN_URL));
});

test("stuck: one block per set-aside ticket, then busy and waiting, spec restored, delegate kept", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  comment(t, 2, outcomeComment("not merged", "Conflicts in a.ts."));
  t.w.tickets[uuid(4)].state = IN_PROGRESS; // set aside and busy: listed once, as set aside
  comment(t, 4, outcomeComment("failed", FAILED.runError));
  const children = await t.deps.linear.getChildren(SPEC_ID);
  const graph = planWave(children, { merged: new Set(), setAside: new Set([uuid(2), uuid(4)]), ours: new Set() });
  assert.equal(await finish(t, { kind: "stuck", graph }), "stuck");
  assert.deepEqual(t.w.calls, ["state:SPEC-1:todo", "elicitation", "save:SPEC-1:true"]);
  assert.equal(t.last().body, specStuck({
    setAside: [
      { ticket: specRef(2), label: "Not merged", text: "Conflicts in a.ts." },
      { ticket: specRef(4), label: "Failed", text: FAILED.runError },
    ],
    busy: [], waiting: [specRef(3)],
  }));
  assert.equal(t.w.tickets[SPEC_ID].delegateId, ME);
});

test("stuck: an old-header question and a new-header one each read under their own label", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  comment(t, 2, "**Factory: question**\n\nWhich color?");
  comment(t, 3, outcomeComment("human", "Needs a designer."));
  t.w.children = [uuid(2), uuid(3)];
  const children = await t.deps.linear.getChildren(SPEC_ID);
  const graph = planWave(children, { merged: new Set(), setAside: new Set([uuid(2), uuid(3)]), ours: new Set() });
  assert.equal(await finish(t, { kind: "stuck", graph }), "stuck");
  assert.equal(t.last().body, specStuck({
    setAside: [
      { ticket: specRef(2), label: "Question", text: "Which color?" },
      { ticket: specRef(3), label: "Needs a person", text: "Needs a designer." },
    ],
    busy: [], waiting: [],
  }));
});

test("stuck: a won't-do ticket keeps its fixed reason and the explanation", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  const text = `${WONTFIX_TEXT["already-implemented"]}\n\nIt exists.`;
  comment(t, 3, outcomeComment("wontfix", text));
  t.w.children = [uuid(2), uuid(3)];
  const children = await t.deps.linear.getChildren(SPEC_ID);
  const graph = planWave(children, { merged: new Set(), setAside: new Set([uuid(3)]), ours: new Set() });
  assert.equal(await finish(t, { kind: "stuck", graph }), "stuck");
  assert.equal(t.last().body, specStuck({
    setAside: [{ ticket: specRef(3), label: "Won't do", text }], busy: [], waiting: [],
  }));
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
  assert.equal(t.last().body, specStuck({
    setAside: [{ ticket: specRef(2), label: "Question", text: "Which color?" }], busy: [], waiting: [specRef(3)],
  }));
});

test("stopped: spec restored, the delegate removed before the closing message", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  assert.equal(await finish(t, { kind: "stopped" }), "stopped");
  assert.deepEqual(t.w.calls, ["state:SPEC-1:todo", "undelegate:SPEC-1", "response", "save:SPEC-1:true"]);
  assert.equal(t.last().body, STOPPED_SPEC);
});

test("reporting fails: failed, not reported", async () => {
  const t = specWorld();
  t.w.tickets[SPEC_ID].state = IN_PROGRESS;
  t.w.fail.add("response");
  assert.equal(await finish(t, { kind: "stopped" }), "failed");
  assert.ok(!t.w.saved.some((s) => s.reported));
  assert.ok(t.w.logs.includes("reporting"));
});
