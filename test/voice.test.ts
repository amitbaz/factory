import { test } from "node:test";
import assert from "node:assert/strict";
import type { Outcome } from "../src/outcome.ts";
import * as voice from "../src/voice.ts";

const a = { identifier: "ENG-1", url: "https://linear.app/x/issue/ENG-1" };
const b = { identifier: "ENG-2", url: "https://linear.app/x/issue/ENG-2" };
const spec = { identifier: "ENG-0", url: "https://linear.app/x/issue/ENG-0" };
const pr = "https://github.com/o/r/pull/1";
const run = "https://github.com/o/r/actions/runs/1";

const outcomes: Outcome[] = [
  { kind: "done", prTitle: "T", prBody: "B", summary: "Fixed it." },
  { kind: "blocked", question: "Which one?" },
  { kind: "stopped" },
  { kind: "failed", reason: "It broke." },
  { kind: "propose", proposal: "Do X." },
  { kind: "needs-info", questions: "What is Y?" },
  { kind: "human", reason: "Needs a designer." },
  { kind: "wontfix", why: "rejected", explanation: "Not worth it." },
];

const samples: Record<string, () => string[]> = {
  ref: () => [voice.ref(a)],
  NOT_A_TICKET: () => [voice.NOT_A_TICKET],
  cantStartYet: () => [voice.cantStartYet(["a", "b"])],
  MISSING: () => {
    const { oneRepoLabel, specBusy, blockers, ...fixed } = voice.MISSING;
    return [...Object.values(fixed), oneRepoLabel(2), specBusy(spec), blockers([a, b], spec)];
  },
  appNotInstalled: () => [voice.appNotInstalled("o/r")],
  dispatched: () => [voice.dispatched("o/r")],
  DISPATCH_FAILED: () => [voice.DISPATCH_FAILED],
  started: () => [voice.started({ triageFirst: true }), voice.started({ triageFirst: false })],
  TRIAGED_IMPLEMENTING: () => [voice.TRIAGED_IMPLEMENTING],
  stillWorking: () => [voice.stillWorking(9)],
  IMPLEMENTED: () => [voice.IMPLEMENTED],
  BUILT_FOR_WAVE: () => [voice.BUILT_FOR_WAVE],
  SET_ASIDE_FOR_WAVE: () => [voice.SET_ASIDE_FOR_WAVE],
  TICKET_PLAN: () => Object.values(voice.TICKET_PLAN),
  SPEC_PLAN: () => [voice.SPEC_PLAN.plan(1), voice.SPEC_PLAN.build(2), voice.SPEC_PLAN.merge(3), voice.SPEC_PLAN.pr],
  LINK: () => Object.values(voice.LINK),
  LIVE: () => Object.values(voice.LIVE),
  resultEvidence: () => [voice.resultEvidence("triage", true), voice.resultEvidence("implement", false)],
  SPEC_STARTED: () => [voice.SPEC_STARTED],
  building: () => [voice.building([a, b])],
  mergedNext: () => [voice.mergedNext([a], [b]), voice.mergedNext([], [b])],
  closing: () => outcomes.map((o) => voice.closing(o, { note: "Note.", prUrl: pr, runUrl: run, ciNote: voice.CI_NOTE }).body),
  failure: () => [voice.failure("It broke.", run), voice.failure("It broke.", run, "Nothing was merged.")],
  specBuilt: () => [voice.specBuilt([a, b], pr, ""), voice.specBuilt([a], pr, voice.CI_NOTE)],
  specAlreadyMerged: () => [voice.specAlreadyMerged(pr)],
  specStuck: () => [voice.specStuck({ setAside: [{ ticket: a, label: "Question", text: "Which one?" }], busy: [b], waiting: [spec] })],
  STOPPED_SPEC: () => [voice.STOPPED_SPEC],
  runEnded: () => [voice.runEnded(run)],
  FAILED: () => Object.values(voice.FAILED),
  PR_SETTING: () => [voice.PR_SETTING],
  CI_NOTE: () => [voice.CI_NOTE],
  WORKFLOW_NOTE: () => [voice.WORKFLOW_NOTE],
  WORKFLOW_NOTE_TOO_LARGE: () => [voice.WORKFLOW_NOTE_TOO_LARGE],
  WONTFIX_TEXT: () => Object.values(voice.WONTFIX_TEXT),
  TRIAGE_WONTFIX_HEAD: () => Object.values(voice.TRIAGE_WONTFIX_HEAD),
  PROPOSAL_FALLBACK: () => [voice.PROPOSAL_FALLBACK],
  SAFE: () => {
    const { partialPushed, waveOnSpec, ...fixed } = voice.SAFE;
    return [...Object.values(fixed), partialPushed("amy/eng-1-fix"), waveOnSpec([a, b])];
  },
};

const NEVER = ["great question", "i hope this helps", "sorry", "apolog", "happy to help", "as an ai"];

test("every export has a sample", () => assert.deepEqual(Object.keys(voice).sort(), Object.keys(samples).sort()));

for (const [name, sample] of Object.entries(samples)) {
  test(`${name} reads in the voice`, () => {
    for (const s of sample()) {
      assert.doesNotMatch(s, /\p{Extended_Pictographic}/u);
      for (const p of NEVER) assert.ok(!s.toLowerCase().includes(p), `${name} says "${p}"`);
      assert.doesNotMatch(s, /hopper/i);
      assert.doesNotMatch(s, /\bFactory\b/);
      assert.doesNotMatch(s.trim(), /^\S+\.$/);
    }
  });
}

test("a spec ticket's push failure claims only its own branch", () => {
  assert.ok(voice.FAILED.ticketPushFailed.includes("this ticket's"));
  assert.ok(!voice.FAILED.ticketPushFailed.includes("this run"));
  assert.ok(!voice.SAFE.specBranchUntouched.includes("anything"));
});

test("cantStartYet is a bullet list", () => assert.ok(voice.cantStartYet(["a", "b"]).includes("\n\n- a\n- b\n\n")));

test("a failure says what happened, then what is safe, and ends with the run link", () => {
  const body = voice.closing({ kind: "failed", reason: "R" }, { note: "N", prUrl: "", runUrl: "https://run" }).body;
  assert.ok(body.endsWith("https://run"));
  assert.ok(body.indexOf("R") < body.indexOf("N"));
});

test("closing keeps each outcome's activity type", () => {
  const types = outcomes.map((o) => voice.closing(o, { note: "", prUrl: pr, runUrl: run }).type);
  assert.deepEqual(types, ["response", "elicitation", "response", "error", "elicitation", "elicitation", "response", "response"]);
});

test("done carries the summary and the PR", () => {
  const body = voice.closing(outcomes[0], { note: "", prUrl: pr, runUrl: run }).body;
  assert.ok(body.includes("Fixed it."));
  assert.ok(body.includes(pr));
});

test("specStuck gives each set-aside ticket its own block", () => {
  const body = voice.specStuck({
    setAside: [{ ticket: a, label: "Question", text: "Which one?" }, { ticket: b, label: "Question", text: "Why?" }],
    busy: [], waiting: [],
  });
  assert.ok(body.includes(`**${a.url} · Question**\n\nWhich one?`));
  assert.ok(body.includes(`**${b.url} · Question**\n\nWhy?`));
});

test("the coerced proposal's fallback does not repeat closing()'s pointer to the ticket", () => {
  const body = voice.closing({ kind: "propose", proposal: voice.PROPOSAL_FALLBACK }, { note: "", prUrl: "", runUrl: run }).body;
  assert.equal(body.split("on the ticket").length, 2);
});

test("building names every ticket by its url", () => {
  const body = voice.building([a, b]);
  assert.ok(body.includes(a.url) && body.includes(b.url));
});

test("the started refusal says why without naming In Review, where a new run may start", () => {
  const s = voice.MISSING.started;
  assert.ok(!s.includes("In Review"));
  assert.ok(s.includes("a run may still be going"));
  assert.ok(s.includes("by hand"));
});
