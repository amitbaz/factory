import { test } from "node:test";
import assert from "node:assert/strict";
import { FAILED } from "../src/voice.ts";
import { chooseBranch, decideOutcome, resultSchema, type Pr } from "../src/outcome.ts";

const done = { status: "done" as const, summary: "S", checks: [{ command: "npm test", result: "1 passed" }] };
const none = { stopped: false, error: false, commits: 1 };

test("stop beats a finished result", () =>
  assert.equal(decideOutcome({ ...none, stopped: true, result: done, commits: 2 }).kind, "stopped"));
test("stop beats an error", () =>
  assert.equal(decideOutcome({ ...none, stopped: true, error: true }).kind, "stopped"));
test("done with commits carries the result", () =>
  assert.deepEqual(decideOutcome({ ...none, result: done }), { kind: "done", summary: "S" }));
test("done without commits fails", () =>
  assert.deepEqual(decideOutcome({ ...none, result: done, commits: 0 }), { kind: "failed", reason: FAILED.noCommits }));
test("blocked keeps the question", () =>
  assert.deepEqual(decideOutcome({ ...none, result: { status: "blocked", question: "Q?" } }), { kind: "blocked", question: "Q?" }));
test("blocked without commits is still blocked", () =>
  assert.deepEqual(decideOutcome({ ...none, commits: 0, result: { status: "blocked", question: "Q?" } }), { kind: "blocked", question: "Q?" }));
test("error fails even with commits", () =>
  assert.deepEqual(decideOutcome({ ...none, error: true, commits: 3 }), { kind: "failed", reason: FAILED.runError }));
test("error beats a blocked or done result", () => {
  assert.equal(decideOutcome({ ...none, error: true, result: done }).kind, "failed");
  assert.equal(decideOutcome({ ...none, error: true, result: { status: "blocked", question: "Q?" } }).kind, "failed");
});
test("missing result fails", () => {
  assert.deepEqual(decideOutcome({ ...none }), { kind: "failed", reason: FAILED.noResult });
});
test("failed reason is fixed text, never agent output", () => {
  const o = decideOutcome({ ...none, result: { ...done, summary: "AGENT TEXT" }, commits: 0 });
  assert.ok(o.kind === "failed" && o.reason.length > 0 && !o.reason.includes("AGENT TEXT"));
});

test("resultSchema accepts both shapes", () => {
  assert.ok(resultSchema.safeParse(done).success);
  assert.ok(resultSchema.safeParse({ status: "blocked", question: "Q?" }).success);
});
test("resultSchema: a done result needs checks", () => {
  assert.ok(!resultSchema.safeParse({ status: "done", summary: "S" }).success);
  assert.ok(resultSchema.safeParse({ status: "done", summary: "S", checks: [] }).success);
});
test("resultSchema rejects empty strings and unknown status", () => {
  for (const k of ["summary"]) assert.ok(!resultSchema.safeParse({ ...done, [k]: "" }).success, k);
  assert.ok(!resultSchema.safeParse({ status: "blocked", question: "" }).success);
  assert.ok(!resultSchema.safeParse({ status: "other", question: "Q?" }).success);
  assert.ok(!resultSchema.safeParse({ status: "done", summary: "S" }).success);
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
