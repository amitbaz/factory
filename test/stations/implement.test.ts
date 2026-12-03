import { test } from "node:test";
import assert from "node:assert/strict";
import { implement } from "../../src/stations/implement.ts";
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
