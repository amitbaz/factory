import { test } from "node:test";
import assert from "node:assert/strict";
import { evidenceLines, specPrBody, ticketPrBody, type PrText } from "../src/pr-body.ts";
import type { Finding, ReviewEnd } from "../src/stations/review.ts";
import { REVIEW_SAID } from "../src/voice.ts";

const text: PrText = { title: "Add X", why: "Because X.", summary: "- did x", decisions: "- chose y", mergeDanger: "Low." };
const checks = [{ command: "npm test", result: "41 passed" }, { command: "npm run typecheck", result: "clean" }];
const note: Finding = { blocking: false, axis: "standards", where: "src/b.ts:9", text: "Rename this." };
const approved: ReviewEnd = { status: "approved", rounds: 2, open: [], notes: [note] };
const ticket = { identifier: "ABC-1", title: "Do X" };

test("ticketPrBody: every section in order, code-owned parts verbatim", () => {
  const { title, body } = ticketPrBody({ text, ticket, summary: "Did X.", checks, review: approved });
  assert.equal(title, "Add X");
  assert.ok(body.startsWith("Because X."));
  const at = ["## Summary", "## Decisions", "## Evidence", "## Merge danger", "## Review"].map((h) => body.indexOf(h));
  assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])));
  assert.ok(body.includes("- `npm test`: 41 passed"));
  assert.ok(body.includes("Review: passed after 2 rounds."));
  assert.ok(body.includes("<details><summary>Non-blocking notes (1)</summary>"));
  assert.ok(body.includes("- `src/b.ts:9`: Rename this."));
  assert.ok(body.endsWith("Closes ABC-1"));
});

test("ticketPrBody: empty decisions and summary leave their sections out", () => {
  const { body } = ticketPrBody({ text: { ...text, summary: "", decisions: "" }, ticket, summary: "Did X.", checks, review: approved });
  assert.ok(!body.includes("## Summary") && !body.includes("## Decisions"));
  assert.ok(body.includes("## Evidence") && body.includes("## Merge danger"));
});

test("ticketPrBody: no PR text falls back to the ticket title and the summary's lead sentence, keeping Evidence and Review", () => {
  const { title, body } = ticketPrBody({ text: null, ticket, summary: "Did X.\n\n+++ Details\nlots\n+++", checks: [], review: approved });
  assert.equal(title, "Do X");
  assert.ok(body.startsWith("Did X.\n\n## Evidence\n\nNo checks were reported."));
  assert.ok(!body.includes("## Summary") && !body.includes("## Decisions") && !body.includes("## Merge danger"));
  assert.ok(body.includes("## Review") && body.endsWith("Closes ABC-1"));
});

test("ticketPrBody: open findings are listed under Review", () => {
  const open: Finding = { blocking: true, axis: "brief", where: "src/a.ts:3", text: "Missing 404." };
  const { body } = ticketPrBody({ text, ticket, summary: "s", checks, review: { status: "open", rounds: 3, open: [open], notes: [] } });
  assert.ok(body.includes(REVIEW_SAID.open(3)));
  assert.ok(body.includes("- `src/a.ts:3`: Missing 404."));
  assert.ok(!body.includes("<details>"));
});

const tickets = [
  { identifier: "ABC-2", title: "First", summary: "Did first.\n\n+++ D\nx\n+++", record: "**Review**\nReview: passed on the first round." },
  { identifier: "ABC-3", title: "Second", summary: "Did second.", record: "**Review**\nr2" },
];

test("specPrBody: one block per ticket with its record, merge checks under Evidence, Closes lists all", () => {
  const { title, body } = specPrBody({ text, spec: { identifier: "ABC-1", title: "Spec" }, tickets, mergeChecks: checks });
  assert.equal(title, "Add X");
  assert.ok(body.includes("## Tickets\n\n### ABC-2: First\n\nDid first.\n\n**Review**\nReview: passed on the first round.\n\n### ABC-3: Second"));
  assert.ok(body.includes("## Evidence\n\nAfter merging:\n- `npm test`: 41 passed"));
  assert.ok(body.endsWith("Closes ABC-1, ABC-2, ABC-3"));
});

test("specPrBody: no merge checks, no Evidence section", () => {
  const { title, body } = specPrBody({ text: null, spec: { identifier: "ABC-1", title: "Spec" }, tickets, mergeChecks: [] });
  assert.equal(title, "Spec");
  assert.ok(body.startsWith("Implements ABC-1: Spec."));
  assert.ok(!body.includes("## Evidence"));
});

test("evidenceLines: no checks says so", () => assert.equal(evidenceLines([]), "No checks were reported."));
