import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseBranch, decideOutcome, resultSchema, type Pr } from "../src/outcome.ts";

const done = { status: "done" as const, prTitle: "T", prBody: "B", summary: "S" };
const none = { stopped: false, error: false, newCommits: 1 };

test("stop beats a finished result", () =>
  assert.equal(decideOutcome({ ...none, stopped: true, result: done, newCommits: 2 }).kind, "stopped"));
test("stop beats an error", () =>
  assert.equal(decideOutcome({ ...none, stopped: true, error: true }).kind, "stopped"));
test("done with commits carries the result", () =>
  assert.deepEqual(decideOutcome({ ...none, result: done }), { kind: "done", prTitle: "T", prBody: "B", summary: "S" }));
test("done without commits fails", () =>
  assert.equal(decideOutcome({ ...none, result: done, newCommits: 0 }).kind, "failed"));
test("blocked keeps the question", () =>
  assert.deepEqual(decideOutcome({ ...none, result: { status: "blocked", question: "Q?" } }), { kind: "blocked", question: "Q?" }));
test("blocked without commits is still blocked", () =>
  assert.deepEqual(decideOutcome({ ...none, newCommits: 0, result: { status: "blocked", question: "Q?" } }), { kind: "blocked", question: "Q?" }));
test("error fails even with commits", () =>
  assert.equal(decideOutcome({ ...none, error: true, newCommits: 3 }).kind, "failed"));
test("error beats a blocked or done result", () => {
  assert.equal(decideOutcome({ ...none, error: true, result: done }).kind, "failed");
  assert.equal(decideOutcome({ ...none, error: true, result: { status: "blocked", question: "Q?" } }).kind, "failed");
});
test("missing result fails", () => {
  const o = decideOutcome({ ...none });
  assert.equal(o.kind, "failed");
});
test("failed reason is fixed text, never agent output", () => {
  const o = decideOutcome({ ...none, result: { ...done, summary: "AGENT TEXT" }, newCommits: 0 });
  assert.ok(o.kind === "failed" && o.reason.length > 0 && !o.reason.includes("AGENT TEXT"));
});

test("resultSchema accepts both shapes", () => {
  assert.ok(resultSchema.safeParse(done).success);
  assert.ok(resultSchema.safeParse({ status: "blocked", question: "Q?" }).success);
});
test("resultSchema rejects empty strings and unknown status", () => {
  for (const k of ["prTitle", "prBody", "summary"]) assert.ok(!resultSchema.safeParse({ ...done, [k]: "" }).success, k);
  assert.ok(!resultSchema.safeParse({ status: "blocked", question: "" }).success);
  assert.ok(!resultSchema.safeParse({ status: "other", question: "Q?" }).success);
  assert.ok(!resultSchema.safeParse({ status: "done", prTitle: "T" }).success);
});

type Seen = Record<string, { exists: boolean; pr: Pr | null }>;
const look = (seen: Seen) => (b: string) => seen[b] ?? { exists: false, pr: null };

test("nothing exists: base, fresh", () =>
  assert.deepEqual(chooseBranch("x", look({})), { branch: "x", continueFrom: false, openPr: null }));
test("exists without PR: base, continue", () =>
  assert.deepEqual(chooseBranch("x", look({ x: { exists: true, pr: null } })), { branch: "x", continueFrom: true, openPr: null }));
test("open PR: base, continue, with its number", () =>
  assert.deepEqual(chooseBranch("x", look({ x: { exists: true, pr: { number: 7, state: "OPEN" } } })), { branch: "x", continueFrom: true, openPr: 7 }));
test("merged on x and closed on x-2: x-3, fresh", () =>
  assert.deepEqual(chooseBranch("x", look({
    x: { exists: true, pr: { number: 1, state: "MERGED" } },
    "x-2": { exists: true, pr: { number: 2, state: "CLOSED" } },
  })), { branch: "x-3", continueFrom: false, openPr: null }));
test("merged on x with its remote branch deleted: x-2, fresh", () =>
  assert.deepEqual(chooseBranch("x", look({ x: { exists: false, pr: { number: 1, state: "MERGED" } } })), { branch: "x-2", continueFrom: false, openPr: null }));
test("closed x skipped, x-2 has open PR: continues x-2", () =>
  assert.deepEqual(chooseBranch("x", look({
    x: { exists: true, pr: { number: 1, state: "CLOSED" } },
    "x-2": { exists: true, pr: { number: 5, state: "OPEN" } },
  })), { branch: "x-2", continueFrom: true, openPr: 5 }));
test("closed x skipped, x-2 exists without PR: continues x-2", () =>
  assert.deepEqual(chooseBranch("x", look({
    x: { exists: true, pr: { number: 1, state: "CLOSED" } },
    "x-2": { exists: true, pr: null },
  })), { branch: "x-2", continueFrom: true, openPr: null }));
