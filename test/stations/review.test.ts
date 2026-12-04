import { test } from "node:test";
import assert from "node:assert/strict";
import { REVIEW_TIMEOUT_MS, review, type ReviewResult } from "../../src/stations/review.ts";
import type { Ticket } from "../../src/linear.ts";
import type { AgentInput, Kit } from "../../src/foreman.ts";

const state = { id: "s", name: "Todo", type: "unstarted", position: 0 };
const ticket: Ticket = {
  id: "i1", identifier: "ENG-1", title: "Add it", description: "d", url: "u", branchName: "amy/eng-1",
  delegateId: "app", parent: null, blockers: [], state, teamStates: [state], labels: [], comments: [],
};
const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40);
const o = {
  branch: "amy/eng-1", range: { base: A, head: B },
  claims: { summary: "Did it.", checks: [{ command: "npm test", result: "4 passed" }] },
  earlier: [{ blocking: true, axis: "brief" as const, where: "src/a.ts:3", text: "Missing 404." }],
  limitMs: REVIEW_TIMEOUT_MS,
};

function setup(o2: { run?: (a: AgentInput) => Promise<ReviewResult>; head?: () => Promise<string> } = {}) {
  const logs: string[] = [], errors: unknown[] = [], resets: [string, string][] = [];
  const seen = { branch: "", prompt: "", limit: 0 };
  const kit: Kit = {
    me: "app", messages: [],
    log: (step, err) => { logs.push(step); if (err !== undefined) errors.push(err); },
    watch: async (branch, prompt, limit, agent) => {
      Object.assign(seen, { branch, prompt, limit });
      return agent({ branch, prompt, signal: new AbortController().signal });
    },
  };
  const deps = {
    git: { head: o2.head ?? (async () => B), resetBranch: async (b: string, sha: string) => { resets.push([b, sha]); } },
    runReview: o2.run ?? (async () => ({ findings: [] })),
  };
  return { kit, deps, logs, errors, resets, seen };
}

test("review: runs on the ticket branch with the range, claims and earlier findings in the prompt", async () => {
  const s = setup();
  const result = await review(ticket, s.kit, s.deps, o);
  assert.equal(s.seen.branch, "amy/eng-1");
  assert.equal(s.seen.limit, REVIEW_TIMEOUT_MS);
  for (const text of [`git diff ${A}...${B}`, "Did it.", "`npm test`: 4 passed", "1. [brief] `src/a.ts:3`: Missing 404."])
    assert.ok(s.seen.prompt.includes(text), text);
  assert.deepEqual(result, { findings: [] });
  assert.deepEqual(s.logs, ["running the reviewer"]);
  assert.deepEqual(s.resets, []);
});

test("review: the agent fails → null, fixed log only", async () => {
  const s = setup({ run: async () => { throw new Error("secret finding text"); } });
  assert.equal(await review(ticket, s.kit, s.deps, o), null);
  assert.deepEqual(s.logs, ["running the reviewer", "the review"]);
  assert.equal(s.errors.length, 1);
  assert.ok(!s.logs.some((l) => l.includes("secret")));
});

test("review: an answer that is not findings → null", async () => {
  const s = setup({ run: async () => ({ findings: [{ blocking: true }] }) as never });
  assert.equal(await review(ticket, s.kit, s.deps, o), null);
  assert.deepEqual(s.logs, ["running the reviewer", "the review"]);
});

test("review: the reviewer moved the branch → reset to the reviewed head, null", async () => {
  const s = setup({ head: async () => C });
  assert.equal(await review(ticket, s.kit, s.deps, o), null);
  assert.deepEqual(s.resets, [["amy/eng-1", B]]);
  assert.deepEqual(s.logs, ["running the reviewer", "the reviewer moved the branch"]);
});

test("review: the branch moved even though the agent failed → still reset", async () => {
  const s = setup({ run: async () => { throw new Error("secret"); }, head: async () => C });
  assert.equal(await review(ticket, s.kit, s.deps, o), null);
  assert.deepEqual(s.resets, [["amy/eng-1", B]]);
  assert.deepEqual(s.logs, ["running the reviewer", "the review", "the reviewer moved the branch"]);
});

test("review: a failed head read is logged and the review does not count", async () => {
  const s = setup({ head: async () => { throw new Error("secret"); } });
  assert.equal(await review(ticket, s.kit, s.deps, o), null);
  assert.deepEqual(s.logs, ["running the reviewer", "the review"]);
});

test("review: a failed reset is logged and the review does not count", async () => {
  const s = setup({ head: async () => C });
  s.deps.git.resetBranch = async () => { throw new Error("secret"); };
  assert.equal(await review(ticket, s.kit, s.deps, o), null);
  assert.deepEqual(s.logs, ["running the reviewer", "the reviewer moved the branch", "the review"]);
});
