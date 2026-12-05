import { test } from "node:test";
import assert from "node:assert/strict";
import { countWork, fix, implement, FIX_TIMEOUT_MS, type Work } from "../../src/stations/implement.ts";
import type { Ticket } from "../../src/linear.ts";
import type { GitDeps, Kit } from "../../src/foreman.ts";

const state = { id: "s", name: "Todo", type: "unstarted", position: 0 };
const ticket: Ticket = {
  id: "i1", identifier: "ENG-1", title: "Add it", description: "d", url: "u", branchName: "amy/eng-1",
  delegateId: "app", parent: null, blockers: [], state, teamStates: [state], labels: [], comments: [],
};

for (const merged of [true, false]) test(`implement on a spec branch: an existing ticket branch is brought up to date (merge ${merged ? "clean" : "conflicts"})`, async () => {
  const calls: string[] = [];
  let prompt = "";
  const git = {
    lookBranch: () => { calls.push("look"); return { exists: true, pr: { number: 9, state: "OPEN" as const } }; },
    exists: (b: string) => { calls.push(`exists:${b}`); return true; },
    prepareBranch: async (c: { branch: string; continueFrom: boolean; openPr: number | null }, base?: string) => {
      calls.push(`prepare:${c.branch}:${c.continueFrom}:${c.openPr}:${base}`); return "start";
    },
    merge: async (into: string, from: string, message: string) => { calls.push(`merge:${into}:${from}:${message}`); return merged; },
    head: async () => "merged-tip",
    track: async (b: string) => { calls.push(`track:${b}`); },
    // From the prepared start the factory's own merge would count too; the agent added 1 after it.
    countCommits: async (start: string | null) => start === "start" ? (merged ? 7 : 1) : start === "merged-tip" ? 1 : 3,
  } as unknown as GitDeps;
  const kit: Kit = {
    me: "app", messages: [], log: () => {},
    watch: async (_b, p) => { prompt = p; return { status: "blocked", question: "q" } as never; },
  };
  const work = await implement(ticket, kit, { git, runImplement: async () => ({ status: "blocked", question: "q" }) },
    async () => false, { base: "amy/eng-0-spec", extra: { notes: "N" } });
  assert.deepEqual(calls, [
    "exists:amy/eng-1", "prepare:amy/eng-1:true:null:amy/eng-0-spec",
    "merge:amy/eng-1:refs/remotes/origin/amy/eng-0-spec:Merge amy/eng-0-spec into amy/eng-1",
    ...merged ? [] : ["track:amy/eng-0-spec"],
  ]);
  assert.ok(prompt.includes(merged ? "BEFORE YOU START\nNothing.\n" : "BEFORE YOU START\nMerge this branch first: amy/eng-0-spec\n"));
  assert.ok(prompt.includes("WAVE NOTES\nN\n"));
  assert.equal(work.newCommits, 1); // the factory's merge of the spec tip is not the agent's work
  assert.equal(work.toDeliver, 3); // counted from the spec branch
});

test("fix: runs on the branch with the findings in the prompt and the fix limit", async () => {
  const logs: string[] = [];
  let seen: { branch: string; prompt: string; limitMs: number } | undefined;
  const result = { status: "done" as const, summary: "Fixed.", checks: [] };
  const kit: Kit = {
    me: "app", messages: [], log: (step) => { logs.push(step); },
    watch: async (branch, prompt, limitMs) => { seen = { branch, prompt, limitMs }; return result as never; },
  };
  const out = await fix(ticket, kit, { runImplement: async () => result },
    { branch: "amy/eng-1", findings: [{ blocking: true, axis: "brief", where: "src/a.ts:3", text: "Missing 404." }], limitMs: FIX_TIMEOUT_MS });
  assert.equal(out, result);
  assert.equal(seen?.branch, "amy/eng-1");
  assert.equal(seen?.limitMs, FIX_TIMEOUT_MS);
  assert.equal(FIX_TIMEOUT_MS, 45 * 60_000);
  assert.ok(seen?.prompt.includes("REVIEW FINDINGS\n1. [brief] `src/a.ts:3`: Missing 404.\n"));
  assert.deepEqual(logs, ["running a fix round"]);
});

test("implement: Work.start is the prepared start", async () => {
  const git = {
    lookBranch: () => ({ exists: false, pr: null }), prepareBranch: async () => "start-sha", countCommits: async () => 2,
  } as unknown as GitDeps;
  const kit: Kit = { me: "app", messages: [], log: () => {}, watch: async () => ({ status: "blocked", question: "q" }) as never };
  const work = await implement(ticket, kit, { git, runImplement: async () => ({ status: "blocked", question: "q" }) }, async () => false);
  assert.equal(work.start, "start-sha");
});

test("countWork: counts from start", async () => {
  const work: Work = { choice: { branch: "b", continueFrom: false, openPr: null }, start: "s", newCommits: 0, toDeliver: 0, error: false, stopped: false };
  const logs: unknown[][] = [];
  await countWork({ countCommits: async () => 3 }, work, undefined, (...a) => { logs.push(a); });
  assert.deepEqual([work.newCommits, work.toDeliver, work.error, logs], [3, 3, false, []]);
});

for (const already of [false, true]) test(`countWork: a throw sets error and logs it (error already ${already})`, async () => {
  const work: Work = { choice: { branch: "b", continueFrom: false, openPr: null }, start: "s", newCommits: 0, toDeliver: 0, error: already, stopped: false };
  const boom = new Error("x");
  const logs: unknown[][] = [];
  await countWork({ countCommits: async () => { throw boom; } }, work, undefined, (...a) => { logs.push(a); });
  assert.equal(work.error, true);
  assert.deepEqual(logs, [["counting commits", boom]]);
});
