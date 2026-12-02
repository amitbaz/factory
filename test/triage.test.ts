import { test } from "node:test";
import assert from "node:assert/strict";
import { latestBrief, TRIAGE_DISCLAIMER, triageComment, triageSchema, type TriageResult } from "../src/triage.ts";

const results: TriageResult[] = [
  { status: "ready", brief: "## Agent Brief\nDo it." },
  { status: "needs-info", notes: "## Triage Notes\nWhat?", questions: "Which db?" },
  { status: "human", brief: "## Agent Brief\nDo it by hand.", reason: "Needs production access." },
  { status: "wontfix", why: "already-implemented", explanation: "The export command does this." },
  { status: "wontfix", why: "rejected", explanation: "Intended behavior." },
];

test("triageSchema accepts each status", () => {
  for (const r of results) assert.deepEqual(triageSchema.parse(r), r);
});

test("triageSchema rejects empty strings, unknown statuses and unknown wontfix reasons", () => {
  assert.equal(triageSchema.safeParse({ status: "ready", brief: "" }).success, false);
  assert.equal(triageSchema.safeParse({ status: "done", brief: "x" }).success, false);
  assert.equal(triageSchema.safeParse({ status: "wontfix", why: "lazy", explanation: "x" }).success, false);
});

test("triageComment starts with the disclaimer and carries the right text", () => {
  for (const r of results) assert.ok(triageComment(r).startsWith(TRIAGE_DISCLAIMER + "\n\n"));
  assert.equal(triageComment(results[0]), `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\nDo it.`);
  assert.equal(triageComment(results[1]), `${TRIAGE_DISCLAIMER}\n\n## Triage Notes\nWhat?`);
  assert.equal(triageComment(results[2]),
    `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\nDo it by hand.\n\n**Why this needs a person:** Needs production access.`);
  assert.equal(triageComment(results[3]), `${TRIAGE_DISCLAIMER}\n\nAlready implemented.\n\nThe export command does this.`);
  assert.equal(triageComment(results[4]), `${TRIAGE_DISCLAIMER}\n\nRejected.\n\nIntended behavior.`);
});

test("triageComment adds the Agent Brief heading to a ready or human brief that lacks it", () => {
  assert.equal(triageComment({ status: "ready", brief: "  \nDo it." }), `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\n\nDo it.`);
  assert.equal(triageComment({ status: "human", brief: "Do it by hand.", reason: "Needs access." }),
    `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\n\nDo it by hand.\n\n**Why this needs a person:** Needs access.`);
  assert.equal(triageComment({ status: "ready", brief: "\n## Agent Brief\nDo it." }), `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\nDo it.`);
  const c = [comment("app", triageComment({ status: "ready", brief: "Do it." }), "2026-12-01T10:00:00.000Z")];
  assert.ok(latestBrief(c, "app"));
});

const comment = (authorId: string | null, body: string, createdAt: string) => ({ author: "x", authorId, body, createdAt });

const brief = (text: string) => `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\n${text}`;

test("latestBrief returns the newest app comment with an Agent Brief", () => {
  const comments = [
    comment("app", brief("old"), "2026-12-01T10:00:00.000Z"),
    comment("app", "Triaged; implementing.", "2026-12-01T10:30:00.000Z"),
    comment("app", brief("new"), "2026-12-01T11:00:00.000Z"),
    comment("u1", brief("from a person"), "2026-12-01T12:00:00.000Z"),
    comment(null, brief("unknown author"), "2026-12-01T13:00:00.000Z"),
  ];
  assert.deepEqual(latestBrief(comments, "app"), { body: brief("new"), createdAt: "2026-12-01T11:00:00.000Z" });
});

test("latestBrief ignores a newer app comment that mentions the heading without starting with it", () => {
  const comments = [
    comment("app", brief("real"), "2026-12-01T10:00:00.000Z"),
    comment("app", `${TRIAGE_DISCLAIMER}\n\n## Triage Notes\n- the old ## Agent Brief was wrong`, "2026-12-01T11:00:00.000Z"),
    comment("app", "## Agent Brief\nno disclaimer", "2026-12-01T12:00:00.000Z"),
  ];
  assert.deepEqual(latestBrief(comments, "app"), { body: brief("real"), createdAt: "2026-12-01T10:00:00.000Z" });
});

test("latestBrief returns null without an app brief", () => {
  assert.equal(latestBrief([], "app"), null);
  assert.equal(latestBrief([comment("u1", brief("x"), "2026-12-01T10:00:00.000Z")], "app"), null);
  assert.equal(latestBrief([comment("app", "Triaged; implementing.", "2026-12-01T10:00:00.000Z")], "app"), null);
});
