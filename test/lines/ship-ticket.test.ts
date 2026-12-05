import { test } from "node:test";
import assert from "node:assert/strict";
import type { Activity, PlanStep } from "../../src/agent-session.ts";
import { payloadSchema, type RunState } from "../../src/foreman.ts";
import type { State, Ticket } from "../../src/linear.ts";
import { shipTicket, type ShipTicketDeps } from "../../src/lines/ship-ticket.ts";
import { createProgress } from "../../src/progress.ts";
import { describeError } from "../../src/safe-error.ts";
import { createJobSandbox, stationsIn, withSandbox, type Box } from "../../src/sandbox.ts";
import type { PrText } from "../../src/pr-body.ts";
import { IMPLEMENT_MODEL } from "../../src/stations/implement.ts";
import type { Finding, ReviewEnd, ReviewResult } from "../../src/stations/review.ts";
import { TRIAGE_HEADER, TRIAGE_MODEL, type TriageResult } from "../../src/stations/triage.ts";
import {
  CI_NOTE, FAILED, IMPLEMENTED, LINK, LIVE, PR_SETTING, REVIEW_SAID, SAFE, TICKET_PLAN, TRIAGED_IMPLEMENTING, WORKFLOW_NOTE,
  WORKFLOW_NOTE_TOO_LARGE, closing, failure, started, stillWorking, withReview,
} from "../../src/voice.ts";

const ME = "app-user";
const TODO: State = { id: "todo", name: "Todo", type: "unstarted", position: 1 };
const IN_PROGRESS: State = { id: "prog", name: "In Progress", type: "started", position: 2 };
const IN_REVIEW: State = { id: "rev", name: "In Review", type: "started", position: 3 };
const DONE: State = { id: "done", name: "Done", type: "completed", position: 4 };
const TRIAGE: State = { id: "triage", name: "Triage", type: "triage", position: -1 };
const BACKLOG: State = { id: "backlog", name: "Backlog", type: "backlog", position: 0 };
const ALL = [TRIAGE, BACKLOG, TODO, IN_PROGRESS, IN_REVIEW, DONE];
const readyBrief = () => ({
  author: "factory", authorId: ME, authorUrl: null, body: `${TRIAGE_HEADER}\n\n## Agent Brief\nDo it.`, createdAt: "2026-12-01T09:00:00.000Z",
});
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const MIN = 60_000;

const payload = {
  issueId: "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a01",
  issueIdentifier: "ABC-1",
  sessionId: "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02",
  requestedAt: "2026-12-01T09:59:00.000Z",
};
const RUN_URL = "https://github.com/acme/app/actions/runs/1";
const PR_URL = "https://github.com/acme/app/pull/7";
const doneResult = { status: "done" as const, summary: "Summary.", checks: [] };
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);
const APPROVED: ReviewEnd = { status: "approved", rounds: 1, open: [], notes: [] };
// One raw stream-json line of the agent's output.
const assistant = (...content: object[]) => JSON.stringify({ type: "assistant", message: { content } });
const use = (name: string, input: object) => ({ type: "tool_use", name, input });

// Records writes in order; reads are left out so the lists stay readable.
function world() {
  const calls: string[] = [];
  const activities: (Activity & { at: number })[] = [];
  const saved: RunState[] = [];
  const timers = new Set<{ ms: number; next: number; fn: () => void; once?: true }>();
  const w = {
    calls, activities, saved, timers,
    plans: [] as PlanStep[][],
    summaries: [] as string[],
    actions: [] as { action: string; parameter: string; ephemeral?: boolean; at: number }[],
    links: [] as string[],
    time: T0,
    newCommits: 1,
    ahead: 1, // of the default branch
    exists: false,
    workflowPatch: null as string | null,
    logs: [] as string[],
    tokens: [] as (string | undefined)[],
    left: false,
    fail: new Set<string>(),
    agentSignal: undefined as AbortSignal | undefined,
    agentInput: undefined as { branch: string; prompt: string } | undefined,
    triageInput: undefined as { branch: string; prompt: string } | undefined,
    prInput: undefined as { branch: string; prompt: string } | undefined,
    prArgs: [] as { title: string; body: string }[],
    head: HEAD_SHA,
    comments: [] as string[],
    ticket: {
      id: payload.issueId, identifier: "ABC-1", title: "Add it", description: "Please `!id` $(id)",
      url: "u", branchName: "amy/abc-1-add-it", delegateId: ME as string | null, parent: null, blockers: [], state: TODO, teamStates: ALL,
      labels: [{ name: "acme/app", parent: "repo" }],
      comments: [readyBrief()],
    } as Ticket,
    session: { stopRequestedAt: null as string | null, dismissedAt: null as string | null,
      messages: [] as { from: "person" | "agent"; body: string }[] },
    pr: null as { number: number; state: "OPEN" | "CLOSED" | "MERGED" } | null,
    agent: async (): Promise<Awaited<ReturnType<ShipTicketDeps["runImplement"]>>> => doneResult,
    triage: async (): Promise<TriageResult> => ({ status: "ready", brief: "## Agent Brief\nDo it." }),
    review: async (): Promise<ReviewResult> => ({ findings: [] }),
    runPrHook: () => {},
    prText: { title: "Title", why: "Why.", summary: "", decisions: "", mergeDanger: "**Door:** two-way" } as PrText,
    // Runs the timers minute by minute, as the clock would.
    async advance(ms: number) {
      const end = w.time + ms;
      while (w.time < end) {
        w.time += MIN;
        for (const t of [...timers]) if (t.next <= w.time) { if (t.once) timers.delete(t); t.next += t.ms; t.fn(); }
        await new Promise((r) => setImmediate(r));
      }
    },
    async untilAborted(ms: number) {
      await w.advance(ms);
      assert.equal(w.agentSignal?.aborted, true, "agent signal should be aborted");
      throw new Error("aborted");
    },
  };
  const hit = (name: string, label = name) => {
    calls.push(label);
    if (w.fail.has(name)) throw new Error(`secret detail from ${name}`);
  };
  const deps: ShipTicketDeps = {
    linear: {
      appUserId: async () => ME,
      getTicket: async () => { if (w.fail.has("getTicket")) throw new Error("x"); return structuredClone(w.ticket); },
      getChildren: async () => [],
      getComment: async () => ({ body: "", authorId: null }),
      getSession: async () => structuredClone(w.session),
      leftStartedAfter: async (_id, since) => {
        assert.equal(since, payload.requestedAt); return w.left;
      },
      setState: async (_id, stateId) => {
        hit("setState", `state:${stateId}`);
        w.ticket.state = ALL.find((s) => s.id === stateId)!;
      },
      clearDelegate: async () => { hit("clearDelegate"); w.ticket.delegateId = null; },
      addEyes: async () => hit("eyes"),
      postComment: async (_id, body) => {
        hit("comment");
        w.comments.push(body);
        w.ticket.comments.push({ author: "factory", authorId: ME, authorUrl: null, body, createdAt: "2026-12-01T10:01:00.000Z" });
        return "c1";
      },
      removeLabel: async (_id, labelId) => {
        hit("removeLabel", `removeLabel:${labelId}`);
        w.ticket.labels = w.ticket.labels.filter((l) => l.id !== labelId);
      },
      addLink: async (_s, label, url) => { assert.ok(url === RUN_URL || url === PR_URL); hit("link"); w.links.push(`${label} ${url}`); },
      postActivity: async (_s, a) => { hit(a.type); activities.push({ ...a, at: w.time }); },
      postAction: async (_s, a) => { if (w.fail.has("action")) throw new Error("secret"); w.actions.push({ ...a, at: w.time }); },
      setPlan: async (_s, plan) => { if (w.fail.has("plan")) throw new Error("secret"); w.plans.push(plan); },
      setSummary: async (_s, summary) => { if (w.fail.has("summary")) throw new Error("secret"); w.summaries.push(summary); },
    },
    progress: undefined as never,
    git: {
      lookBranch: (branch) => ({ exists: (w.exists || w.pr !== null) && branch === w.ticket.branchName, pr: branch === w.ticket.branchName ? w.pr : null }),
      exists: () => w.exists,
      head: async () => w.head,
      mergeBase: async () => BASE_SHA,
      resetBranch: async () => {},
      prepareBranch: async (c) => { hit("prepare", `prepare:${c.branch}`); return "start-sha"; },
      countCommits: async (start) => { if (start === null) return w.ahead; assert.equal(start, "start-sha"); return w.newCommits; },
      push: async (branch, token) => { w.tokens.push(token); hit("push", `push:${branch}`); },
      workflowPatch: async () => w.workflowPatch ?? null,
      track: async () => {},
      merge: async () => true,
      trailers: async () => [],
      contains: async () => false,
      deleteRemote: async () => {},
      dispatch: async () => {},
    },
    pr: {
      create: async ({ branch, ...a }, token) => {
        w.tokens.push(token); w.prArgs.push(a); hit("create"); assert.equal(branch, w.ticket.branchName); assert.match(a.body, /Closes ABC-1$/); return PR_URL;
      },
      update: async (n, a, token) => { w.tokens.push(token); w.prArgs.push(a); hit("update", `update:${n}`); assert.match(a.body, /Closes ABC-1$/); return PR_URL; },
    },
    runImplement: async ({ signal, ...input }) => { w.agentSignal = signal; w.agentInput = input; hit("agent"); return w.agent(); },
    runTriage: async ({ signal, ...input }) => { w.agentSignal = signal; w.triageInput = input; hit("triage"); return w.triage(); },
    runReview: async ({ signal }) => { w.agentSignal = signal; hit("review"); return w.review(); },
    runPr: async ({ signal, ...input }) => { w.agentSignal = signal; w.prInput = input; hit("write-pr"); w.runPrHook(); return w.prText; },
    state: { write: (s) => { saved.push({ ...s }); calls.push(`save:${s.reported}`); } },
    repo: "acme/app",
    runUrl: RUN_URL,
    now: () => w.time,
    every: (ms, fn) => { const t = { ms, next: w.time + ms, fn }; timers.add(t); return () => { timers.delete(t); }; },
    log: (step) => { w.logs.push(step); },
  };
  deps.progress = createProgress({
    linear: deps.linear, sessionId: payload.sessionId, redact: (s) => s.replaceAll("sk-ant-SECRET", "[redacted]"),
    now: () => w.time, log: deps.log,
    after: (ms, fn) => { const t = { ms, next: w.time + ms, fn, once: true as const }; timers.add(t); return () => { timers.delete(t); }; },
  });
  return { ...w, w, deps, run: () => shipTicket(payload, deps), last: () => activities.at(-1)! };
}

const BRANCH = "amy/abc-1-add-it";
const START = ["save:false", "eyes", "state:prog", "link", "thought", `prepare:${BRANCH}`, "agent"];
// Where a done run goes after implement: one review that passes, the implement milestone, then the PR writer.
const REVIEWED = [...START, "review", "response", "write-pr"];
// What the closing activity says, from voice.ts.
const say = (outcome: Parameters<typeof closing>[0], o: { note?: string; prUrl?: string; ciNote?: string } = {}) =>
  closing(outcome, { note: o.note ?? "", prUrl: o.prUrl ?? "", runUrl: RUN_URL, ciNote: o.ciNote }).body;
const STOPPED = say({ kind: "stopped" });
const withApp = (t: ReturnType<typeof world>, fail = false) => {
  t.deps.appToken = async () => { t.w.calls.push("mint"); if (fail) throw new Error("secret detail"); return "ghs_app"; };
};

// --- starting ---

test("conditions unmet at start: skipped, logs a fixed reason", async () => {
  const t = world();
  t.w.ticket.state = IN_PROGRESS;
  assert.equal(await t.run(), "skipped");
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.logs, ["skipped: the ticket does not meet the start conditions"]);
});

test("label names another repo: skipped, no writes", async () => {
  const t = world();
  t.w.ticket.labels[0].name = "acme/other";
  assert.equal(await t.run(), "skipped");
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.logs, ["skipped: the repo label names another repository"]);
});

test("repo:Acme/App in acme/app runs", async () => {
  const t = world();
  t.w.ticket.labels[0] = { name: "repo:Acme/App", parent: null };
  assert.equal(await t.run(), "done");
});

test("a run queued behind one that ended: skipped, no writes", async () => {
  const t = world();
  t.w.left = true;
  assert.equal(await t.run(), "skipped");
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.logs, ["skipped: this request is older than the last run's end"]);
});

for (const key of ["stopRequestedAt", "dismissedAt"] as const) {
  test(`${key} while queued: removes the delegate, says so and starts nothing`, async () => {
    const t = world();
    t.w.session[key] = "2026-12-01T09:59:30.000Z";
    assert.equal(await t.run(), "stopped");
    assert.deepEqual(t.calls, ["clearDelegate", "response"]);
    assert.equal(t.last().body, STOPPED);
  });
}

test("stopped while queued, delegated to someone else since the first read: delegate kept", async () => {
  const t = world();
  t.w.session.stopRequestedAt = "2026-12-01T09:59:30.000Z";
  const real = t.deps.linear.getTicket;
  t.deps.linear.getTicket = async (id) => { const seen = await real(id); t.w.ticket.delegateId = "other"; return seen; };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, ["response"]);
});

test("stopped while queued, removing the delegate fails: no closing message, failed, not reported", async () => {
  const t = world();
  t.w.session.stopRequestedAt = "2026-12-01T09:59:30.000Z";
  t.w.fail.add("clearDelegate");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, ["clearDelegate"]);
  assert.equal(t.saved.some((s) => s.reported), false);
});

test("a stop from before this request does not count", async () => {
  const t = world();
  t.w.session.stopRequestedAt = "2026-12-01T09:58:59.000Z";
  assert.equal(await t.run(), "done");
});

test("a dismissal from before this request does not count", async () => {
  const t = world();
  t.w.session.dismissedAt = "2026-12-01T09:58:59.000Z";
  assert.equal(await t.run(), "done");
});

test("👀, link and first thought are best-effort", async () => {
  const t = world();
  for (const f of ["eyes", "link", "thought"]) t.w.fail.add(f);
  assert.equal(await t.run(), "done");
});

test("moving to In Progress is not best-effort", async () => {
  const t = world();
  t.w.fail.add("setState");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, ["save:false", "eyes", "state:prog", "error", "save:true"]);
});

test("a team with no started state: no state changes, run continues", async () => {
  const t = world();
  t.w.ticket.teamStates = [TODO, DONE];
  assert.equal(await t.run(), "done");
  assert.equal(t.calls.some((c) => c.startsWith("state:")), false);
  assert.equal(t.saved[0].inProgressStateId, null);
});

// --- done ---

test("done: review, PR writer, push, PR, In Review, response with the PR URL", async () => {
  const t = world();
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "create", "link", "state:rev", "response", "save:true"]);
  assert.equal(t.last().body, say({ kind: "done", summary: withReview("Summary.", APPROVED) }, { prUrl: PR_URL }));
  const [{ title, body }] = t.w.prArgs;
  assert.equal(title, "Title");
  assert.ok(body.startsWith("Why."), body);
  assert.ok(body.includes("Passed on the first round."), body);
  assert.ok(body.includes("Closes ABC-1"), body);
  // The writer sees the reviewed range and the brief.
  assert.equal(t.w.prInput?.branch, BRANCH);
  for (const part of [BASE_SHA, HEAD_SHA, "Do it.", "Summary."]) assert.ok(t.w.prInput!.prompt.includes(part), part);
  assert.deepEqual(t.saved[0], {
    issueId: payload.issueId, sessionId: payload.sessionId,
    todoStateId: "todo", inProgressStateId: "prog", reported: false,
  });
  assert.equal(t.timers.size, 0);
  assert.equal(t.w.agentInput?.branch, BRANCH);
  assert.match(t.w.agentInput!.prompt, /^Implement the ticket below[^]*Please `!id` \$\(id\)/);
});

test("done with no In Review state: no second state change", async () => {
  const t = world();
  t.w.ticket.teamStates = [TODO, IN_PROGRESS, DONE];
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "create", "link", "response", "save:true"]);
});

test("done with an open PR: update, not create", async () => {
  const t = world();
  t.w.pr = { number: 5, state: "OPEN" };
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "update:5", "link", "state:rev", "response", "save:true"]);
  assert.equal(t.w.prArgs[0].title, "Title");
  assert.ok(t.w.prArgs[0].body.startsWith("Why."));
});

test("continued branch without a PR, no new commits, ahead of the default branch: PR, no push", async () => {
  const t = world();
  Object.assign(t.w, { exists: true, newCommits: 0, ahead: 2 });
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, "create", "link", "state:rev", "response", "save:true"]);
});

test("done: the closing summary carries the review outcome", async () => {
  const t = world();
  assert.equal(await t.run(), "done");
  assert.ok(t.last().body.includes(REVIEW_SAID.approved(1)), t.last().body);
});

test("review still blocking at the cap: PR opens, In Review, open findings in the closing and the PR", async () => {
  const t = world();
  const finding: Finding = { blocking: true, axis: "brief", where: "src/a.ts", text: "SECRET finding text" };
  t.w.review = async () => ({ findings: [finding] });
  let round = 0;
  // Each fix round moves the branch, so the loop reviews again until the cap.
  t.w.agent = async () => { t.w.head = String(round++).repeat(40); return doneResult; };
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...START, "review", "agent", "review", "agent", "review", "response", "write-pr",
    `push:${BRANCH}`, "create", "link", "state:rev", "response", "save:true"]);
  for (const text of [t.last().body, t.w.prArgs[0].body]) {
    assert.ok(text.includes(REVIEW_SAID.open(3)), text);
    assert.ok(text.includes("`src/a.ts`: SECRET finding text"), text);
  }
  for (const l of t.logs) assert.ok(!l.includes("SECRET"), l);
});

test("the PR writer fails: still done, fallback body with Evidence and Review", async () => {
  const t = world();
  t.w.agent = async () => ({ ...doneResult, checks: [{ command: "npm test", result: "passed" }] });
  t.w.fail.add("write-pr");
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "create", "link", "state:rev", "response", "save:true"]);
  const [{ title, body }] = t.w.prArgs;
  assert.equal(title, "Add it");
  assert.ok(body.startsWith("Summary."), body);
  assert.ok(body.includes("## Evidence\n\n- `npm test`: passed"), body);
  assert.ok(body.includes("## Review\n\nPassed on the first round."), body);
  assert.ok(body.endsWith("Closes ABC-1"), body);
  assert.ok(t.logs.includes("the PR writer"));
});

test("the PR writer gets only the time left before the deadline", async () => {
  const t = world();
  // The review ends 320 minutes into the run's 330-minute budget, so the writer gets 10, not its own 15.
  t.w.review = async () => { t.w.time = T0 + 320 * MIN; return { findings: [] }; };
  t.deps.runPr = async ({ signal }) => {
    t.w.agentSignal = signal;
    t.w.calls.push("write-pr");
    await t.advance(9 * MIN);
    assert.equal(signal.aborted, false);
    return t.w.untilAborted(MIN);
  };
  assert.equal(await t.run(), "done");
  assert.ok(t.calls.includes("write-pr"));
  assert.equal(t.w.prArgs[0].title, "Add it");
  // Past the deadline the writer does not run at all.
  const late = world();
  late.w.review = async () => { late.w.time = T0 + 330 * MIN; return { findings: [] }; };
  assert.equal(await late.run(), "done");
  assert.deepEqual(late.calls, [...START, "review", "response", `push:${BRANCH}`, "create", "link", "state:rev", "response", "save:true"]);
});

test("no time left for the review: the PR still opens and says why, under a fixed log step", async () => {
  const t = world();
  t.w.agent = async () => { t.w.time = T0 + 290 * MIN; return doneResult; }; // implement leaves 40 of the 330 minutes
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...START, "response", "write-pr", `push:${BRANCH}`, "create", "link", "state:rev", "response", "save:true"]);
  assert.ok(t.w.prArgs[0].body.includes(`## Review\n\n${REVIEW_SAID.notRunOutOfTime}`), t.w.prArgs[0].body);
  assert.ok(t.last().body.includes(REVIEW_SAID.notRunOutOfTime), t.last().body);
  assert.ok(t.logs.includes("no time for the review"));
  fixedLogs(t);
});

test("no review base, a head that cannot be read, or one that is not a SHA: no PR writer, fallback body, still done", async () => {
  const noBase = world();
  noBase.deps.git.mergeBase = async () => { throw new Error("secret"); };
  // Only the PR section's read of the head goes wrong: the loop's reads before it stay good.
  const inPrSection = (t: ReturnType<typeof world>, head: () => Promise<string>) => {
    let inPr = false;
    const log = t.deps.log;
    t.deps.log = (step, err) => { if (step === "::group::Pull request") inPr = true; log(step, err); };
    t.deps.git.head = async () => (inPr ? head() : HEAD_SHA);
    return t;
  };
  const noHead = inPrSection(world(), async () => { throw new Error("secret"); });
  const badHead = inPrSection(world(), async () => "$(id)");
  for (const t of [noBase, noHead, badHead]) {
    assert.equal(await t.run(), "done");
    assert.ok(!t.calls.includes("write-pr"));
    assert.equal(t.calls.includes("review"), t !== noBase);
    assert.equal(t.logs.includes("the PR writer"), t !== noBase);
    assert.equal(t.w.prArgs[0].title, "Add it");
    assert.ok(t.w.prArgs[0].body.includes("## Evidence"));
    for (const l of t.logs) assert.ok(!l.includes("secret") && !l.includes("$(id)"), l);
  }
  assert.ok(noBase.w.prArgs[0].body.includes(REVIEW_SAID.notRun));
});

test("a stop during the PR writer: stopped, no PR, Todo, delegate removed", async () => {
  const t = world();
  t.deps.runPr = async ({ signal }) => {
    t.w.agentSignal = signal;
    t.w.calls.push("write-pr");
    t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z";
    return t.w.untilAborted(MIN);
  };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "state:todo", "clearDelegate", "response", "save:true"]);
  assert.equal(t.last().body, STOPPED);
});

test("a stop the check after the PR writer finds: stopped, no PR", async () => {
  const t = world();
  t.w.runPrHook = () => { t.w.ticket.delegateId = "someone-else"; };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "state:todo", "response", "save:true"]);
});

test("the check after the PR writer cannot be made: failed, no PR", async () => {
  const t = world();
  // Only the check right after the writer fails; the closing's own reads still work.
  t.w.runPrHook = () => {
    const real = t.deps.linear.getTicket;
    t.deps.linear.getTicket = async () => { t.deps.linear.getTicket = real; throw new Error("secret"); };
  };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "state:todo", "error", "save:true"]);
  assert.ok(t.logs.includes("checking Linear"));
});

test("a stop during review: stopped, no PR writer, no PR", async () => {
  const t = world();
  t.w.review = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...START, "review", `push:${BRANCH}`, "state:todo", "clearDelegate", "response", "save:true"]);
  assert.equal(t.last().body, STOPPED);
});

test("blocked from the first implement: no review, no PR writer (unchanged)", async () => {
  const t = world();
  t.w.agent = async () => ({ status: "blocked", question: "Which one?" });
  assert.equal(await t.run(), "blocked");
  assert.ok(!t.calls.includes("review") && !t.calls.includes("write-pr"));
});

// --- not done ---

test("continued branch without a PR, nothing ahead of the default branch: no push, no PR, failed", async () => {
  const t = world();
  Object.assign(t.w, { exists: true, newCommits: 0, ahead: 0 });
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, "state:todo", "error", "save:true"]);
});

test("open PR, no new commits: failed even though the branch is ahead", async () => {
  const t = world();
  t.w.pr = { number: 5, state: "OPEN" };
  Object.assign(t.w, { newCommits: 0, ahead: 2 });
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, "state:todo", "error", "save:true"]);
});

test("comparing a continued branch with the default branch fails: pushed, no PR, failed", async () => {
  const t = world();
  t.w.exists = true;
  t.deps.git.countCommits = async (start) => { if (start === null) throw new Error("x"); return 1; };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", "error", "save:true"]);
  assert.equal(t.last().body, failure(FAILED.runError, RUN_URL, SAFE.partialPushed(BRANCH)));
});

test("blocked: push, no PR, Todo, elicitation with the question", async () => {
  const t = world();
  t.w.agent = async () => ({ status: "blocked", question: "Which one?" });
  assert.equal(await t.run(), "blocked");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", "elicitation", "save:true"]);
  assert.equal(t.last().body, say({ kind: "blocked", question: "Which one?" }));
});

test("blocked with a failing push still asks the question and says so", async () => {
  const t = world();
  t.w.agent = async () => ({ status: "blocked", question: "Which one?" });
  t.w.fail.add("push");
  assert.equal(await t.run(), "blocked");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", "elicitation", "save:true"]);
  assert.equal(t.last().body, say({ kind: "blocked", question: "Which one?" }, { note: FAILED.partialPushFailed }));
});

test("agent rejects: push, no PR, Todo, error with the run URL and no text from the error", async () => {
  const t = world();
  t.w.agent = async () => { throw new Error("secret agent text"); };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", "error", "save:true"]);
  assert.match(t.last().body, /actions\/runs\/1/);
  assert.doesNotMatch(t.last().body, /secret/);
  assert.equal(t.last().body, failure(FAILED.runError, RUN_URL, SAFE.partialPushed(BRANCH)));
});

test("agent rejects and the push fails: still reported", async () => {
  const t = world();
  t.w.agent = async () => { throw new Error("secret agent text"); };
  t.w.fail.add("push");
  assert.equal(await t.run(), "failed");
  assert.ok(t.last().body.includes(FAILED.partialPushFailed));
  assert.doesNotMatch(t.last().body, /secret/);
});

test("no new commits: no push, Todo, error", async () => {
  const t = world();
  t.w.newCommits = 0;
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, "state:todo", "error", "save:true"]);
  // The reason already says there is nothing to deliver.
  assert.equal(t.last().body, failure(FAILED.noCommits, RUN_URL));
});

test("preparing the branch fails: no agent, no push, Todo, error", async () => {
  const t = world();
  t.w.fail.add("prepare");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START.slice(0, -1), "state:todo", "error", "save:true"]);
  assert.equal(t.last().body, failure(FAILED.runError, RUN_URL, SAFE.nothingPushed));
});

test("push throws on done: Todo, error, failed", async () => {
  const t = world();
  t.w.fail.add("push");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "state:todo", "error", "save:true"]);
  assert.equal(t.last().body, failure(FAILED.pushFailed, RUN_URL));
  assert.doesNotMatch(t.last().body, /secret/);
});

test("push refused for a workflow change: error says why and carries the patch, fenced", async () => {
  const t = world();
  t.w.fail.add("push");
  const patch = "--- a/.github/workflows/ci.yml\n+  run: echo ```x```";
  t.w.workflowPatch = patch;
  assert.equal(await t.run(), "failed");
  const fence = "````";
  assert.equal(t.last().body, failure(FAILED.pushFailed, RUN_URL, `${WORKFLOW_NOTE}\n\n${fence}diff\n${patch}\n${fence}`));
});

test("push refused for a workflow change too large to show: says so, no patch", async () => {
  const t = world();
  t.w.fail.add("push");
  t.w.workflowPatch = "x".repeat(30_001);
  assert.equal(await t.run(), "failed");
  assert.ok(t.last().body.includes(WORKFLOW_NOTE_TOO_LARGE));
  assert.doesNotMatch(t.last().body, /xxx/);
});

test("opening the PR throws: Todo, error, failed", async () => {
  const t = world();
  t.w.fail.add("create");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "create", "state:todo", "error", "save:true"]);
  assert.doesNotMatch(t.last().body, /secret/);
  assert.ok(t.last().body.includes(PR_SETTING));
});

test("updating the PR throws: the error does not mention the setting for creating one", async () => {
  const t = world();
  t.w.pr = { number: 5, state: "OPEN" };
  t.w.fail.add("update");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "update:5", "state:todo", "error", "save:true"]);
  assert.ok(!t.last().body.includes(PR_SETTING));
});

// --- stopping and watching ---

for (const [name, cleared, change] of [
  ["stop request", ["clearDelegate"], (w: ReturnType<typeof world>["w"]) => { w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; }],
  ["dismissal", ["clearDelegate"], (w: ReturnType<typeof world>["w"]) => { w.session.dismissedAt = "2026-12-01T10:00:30.000Z"; }],
  ["removed delegate", [], (w: ReturnType<typeof world>["w"]) => { w.ticket.delegateId = null; }],
  ["another delegate", [], (w: ReturnType<typeof world>["w"]) => { w.ticket.delegateId = "other"; }],
] as const) {
  test(`stopped by ${name}: aborted, push, no PR, Todo, ${cleared.length ? "delegate removed" : "delegate kept as it is"}, message`, async () => {
    const t = world();
    t.w.agent = async () => { change(t.w); return t.w.untilAborted(MIN); };
    assert.equal(await t.run(), "stopped");
    assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", ...cleared, "response", "save:true"]);
    assert.equal(t.last().body, STOPPED);
  });

  test(`${name} just as the agent finishes: no PR`, async () => {
    const t = world();
    t.w.agent = async () => { change(t.w); return doneResult; };
    assert.equal(await t.run(), "stopped");
    assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", ...cleared, "response", "save:true"]);
  });
}

test("stopped, then delegated to someone else before the end: delegate kept", async () => {
  const t = world();
  t.w.agent = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  t.deps.git.push = async () => { t.w.ticket.delegateId = "other"; };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...START, "state:todo", "response", "save:true"]);
  assert.equal(t.w.ticket.delegateId, "other");
});

test("stopped, removing the delegate fails: no closing message, failed, reported: false", async () => {
  const t = world();
  t.w.agent = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  t.w.fail.add("clearDelegate");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", "clearDelegate"]);
  assert.deepEqual(t.saved.map((s) => s.reported), [false]);
});

test("stopped with a failing push: still says stopped", async () => {
  const t = world();
  t.w.agent = async () => { t.w.session.dismissedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  t.w.fail.add("push");
  assert.equal(await t.run(), "stopped");
  assert.equal(t.last().body, say({ kind: "stopped" }, { note: FAILED.partialPushFailed }));
});

test("a person moved the ticket to Done mid-run: aborted, state not changed, delegate removed", async () => {
  const t = world();
  t.w.agent = async () => { t.w.ticket.state = DONE; return t.w.untilAborted(MIN); };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "clearDelegate", "response", "save:true"]);
  assert.equal(t.w.ticket.state, DONE);
});

test("a stop the watch saw counts even if it is undone before the final check", async () => {
  const t = world();
  t.w.agent = async () => {
    t.w.ticket.delegateId = null;
    await t.advance(MIN);
    t.w.ticket.delegateId = ME;
    throw new Error("aborted");
  };
  assert.equal(await t.run(), "stopped");
});

test("a stop from a poll still in flight at the end counts, even if the final check says no", async () => {
  const t = world();
  const real = t.deps.linear.getTicket;
  let releasePoll = () => {};
  t.w.agent = async () => {
    t.deps.linear.getTicket = async (id) => {
      const seen = { ...(await real(id)), delegateId: null };
      await new Promise<void>((r) => { releasePoll = r; });
      return seen;
    };
    await t.advance(MIN);
    t.deps.linear.getTicket = async (id) => {
      releasePoll();
      await new Promise((r) => setImmediate(r));
      t.deps.linear.getTicket = real;
      return real(id);
    };
    return doneResult;
  };
  assert.equal(await t.run(), "stopped");
  // The loop's own check after implement still sees the ticket delegated, so one review runs before the stop lands.
  assert.deepEqual(t.calls, [...START, "review", `push:${BRANCH}`, "state:todo", "clearDelegate", "response", "save:true"]);
});

test("a person moved the ticket while the PR was opening: not moved to In Review", async () => {
  const t = world();
  t.deps.pr.create = async () => { t.w.ticket.state = DONE; return PR_URL; };
  assert.equal(await t.run(), "done");
  assert.equal(t.w.ticket.state, DONE);
});

test("120 minutes pass: aborted, failed", async () => {
  const t = world();
  t.w.agent = async () => {
    await t.advance(119 * MIN);
    assert.equal(t.w.agentSignal?.aborted, false);
    return t.w.untilAborted(MIN);
  };
  assert.equal(await t.run(), "failed");
  assert.equal(t.last().type, "error");
  assert.deepEqual(t.calls.slice(-4), [`push:${BRANCH}`, "state:todo", "error", "save:true"]);
});

test("the timeout does not depend on Linear answering", async () => {
  const t = world();
  t.w.agent = async () => {
    t.w.fail.add("getTicket");
    try { return await t.w.untilAborted(120 * MIN); } finally { t.w.fail.clear(); }
  };
  assert.equal(await t.run(), "failed");
});

test("a result that arrives after the timeout still fails", async () => {
  const t = world();
  t.w.agent = async () => { await t.advance(121 * MIN); return doneResult; };
  assert.equal(await t.run(), "failed");
  assert.equal(t.calls.includes("create"), false);
});

test("a silent 60-minute station gets an ephemeral check-in every 20 minutes, so the session never goes stale", async () => {
  const t = world();
  t.w.agent = async () => { await t.advance(60 * MIN); return doneResult; };
  assert.equal(await t.run(), "done");
  const checkIns = t.activities.filter((a) => a.type === "thought").slice(1);
  assert.deepEqual(checkIns.map((a) => [a.at - T0, a.body, a.ephemeral]),
    [[20 * MIN, stillWorking(20), true], [40 * MIN, stillWorking(40), true], [60 * MIN, stillWorking(60), true]]);
  const times = [...t.activities.map((a) => a.at), T0 + 60 * MIN];
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] <= 20 * MIN);
});

test("a live line counts as a post: an agent at work gets no check-in", async () => {
  const t = world();
  t.w.agent = async () => {
    for (let m = 0; m < 45; m++) {
      t.deps.progress.live(assistant(use("Read", { file_path: `src/${m}.ts` })));
      await t.advance(MIN);
    }
    return doneResult;
  };
  assert.equal(await t.run(), "done");
  assert.equal(t.activities.filter((a) => a.ephemeral).length, 0);
  assert.ok(t.w.actions.length >= 40);
  assert.ok(t.w.actions.every((a) => a.ephemeral === true && a.action === LIVE.read));
});

test("a failing progress thought does not stop the run", async () => {
  const t = world();
  t.w.agent = async () => { t.w.fail.add("thought"); await t.advance(30 * MIN); return doneResult; };
  assert.equal(await t.run(), "done");
});

test("one failed watch poll does not stop the run", async () => {
  const t = world();
  t.w.agent = async () => {
    t.w.fail.add("getTicket");
    await t.advance(MIN);
    t.w.fail.clear();
    await t.advance(MIN);
    return doneResult;
  };
  assert.equal(await t.run(), "done");
});

test("the final check cannot be made: no PR, failed", async () => {
  const t = world();
  t.deps.git.countCommits = async () => { t.w.fail.delete("getTicket"); return 1; };
  t.w.agent = async () => { t.w.fail.add("getTicket"); return doneResult; };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:todo", "error", "save:true"]);
});

// --- reporting ---

for (const fail of ["response", "setState"]) {
  test(`final report throws (${fail}): failed, state file still has reported: false`, async () => {
    const t = world();
    t.w.agent = async () => { t.w.fail.add(fail); return doneResult; };
    assert.equal(await t.run(), "failed");
    assert.deepEqual(t.saved.map((s) => s.reported), [false]);
  });
}

test("payload: UUIDs and an ISO date", () => {
  assert.equal(payloadSchema.safeParse(payload).success, true);
  for (const bad of [{ issueId: "../x" }, { sessionId: "1" }, { requestedAt: "yesterday" }])
    assert.equal(payloadSchema.safeParse({ ...payload, ...bad }).success, false);
});

// --- App token ---

test("App: done mints once after the agent and uses the token for push and PR", async () => {
  const t = world(); withApp(t);
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, "mint", `push:${BRANCH}`, "create", "link", "state:rev", "response", "save:true"]);
  assert.deepEqual(t.w.tokens, ["ghs_app", "ghs_app"]);
  assert.equal(t.last().body, say({ kind: "done", summary: withReview("Summary.", APPROVED) }, { prUrl: PR_URL }));
});

test("App: an open PR is updated with the App token", async () => {
  const t = world(); withApp(t); t.w.pr = { number: 5, state: "OPEN" };
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.tokens, ["ghs_app", "ghs_app"]);
});

test("App: no new commits on a continued branch: no push, PR with the App token", async () => {
  const t = world(); withApp(t); Object.assign(t.w, { exists: true, newCommits: 0, ahead: 2 });
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, "mint", "create", "link", "state:rev", "response", "save:true"]);
  assert.deepEqual(t.w.tokens, ["ghs_app"]);
});

test("App: blocked, stopped and failed runs never mint and push with the default token", async () => {
  for (const setup of [
    (t: ReturnType<typeof world>) => { t.w.agent = async () => ({ status: "blocked", question: "Which one?" }); },
    (t: ReturnType<typeof world>) => { t.w.agent = async () => { throw new Error("boom"); }; },
    // Stopped just as the agent finishes done: the outcome is stopped, so no App token.
    (t: ReturnType<typeof world>) => { t.w.agent = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return doneResult; }; },
  ]) {
    const t = world(); withApp(t); setup(t);
    await t.run();
    assert.ok(!t.calls.includes("mint"));
    assert.deepEqual(t.w.tokens, [undefined]);
  }
});

test("App: the token cannot be made: default token, PR opened, note in the response", async () => {
  const t = world(); withApp(t, true);
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.tokens, [undefined, undefined]);
  assert.ok(t.w.logs.includes("making the App token"));
  assert.equal(t.last().body, say({ kind: "done", summary: withReview("Summary.", APPROVED) }, { prUrl: PR_URL, ciNote: CI_NOTE }));
  assert.doesNotMatch(t.last().body, /secret detail/);
});

test("App: opening the PR with the App token fails: no hint about the Actions setting", async () => {
  const t = world(); withApp(t); t.w.fail.add("create");
  assert.equal(await t.run(), "failed");
  assert.ok(!t.last().body.includes(PR_SETTING));
});

test("App: the token cannot be made and opening the PR fails: the Actions setting hint stays", async () => {
  const t = world(); withApp(t, true); t.w.fail.add("create");
  assert.equal(await t.run(), "failed");
  assert.ok(t.last().body.includes(PR_SETTING));
});

test("no App: push and PR get no token", async () => {
  const t = world();
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.tokens, [undefined, undefined]);
});

// --- triage ---

const untriaged = (t: ReturnType<typeof world>) => {
  t.w.ticket.comments = [];
};
const TRIAGE_START = ["save:false", "eyes", "state:prog", "link", "thought", "prepare:factory-triage", "triage"];
const STEPS = new Set(["::group::Triage", "::group::Implement and review", "::group::Pull request", "::endgroup::", "running triage", "running the agent",
  "running the reviewer", "no time for the review", "no time for a fix round", "running the PR writer", "the PR writer moved the branch", "the run", "pushing", "opening the pull request", "posting the triage comment", "removing the design label"]);
const fixedLogs = (t: ReturnType<typeof world>) => { for (const l of t.logs) assert.ok(STEPS.has(l), `unexpected log: ${l}`); };
const notImplemented = (t: ReturnType<typeof world>) => {
  for (const c of ["agent", `prepare:${BRANCH}`]) assert.ok(!t.calls.includes(c), c);
  assert.ok(!t.calls.some((c) => c.startsWith("push:")));
};

test("already-triaged ticket skips triage", async () => {
  const t = world();
  assert.equal(await t.run(), "done");
  assert.ok(!t.calls.includes("triage"));
  assert.equal(t.activities[0].body, started({ triageFirst: false }));
});

test("triage ready: comment, re-read, implement, PR", async () => {
  const t = world(); untriaged(t);
  assert.equal(await t.run(), "done");
  const order = ["prepare:factory-triage", "triage", "comment", `prepare:${BRANCH}`, "agent", "create"];
  assert.deepEqual(t.calls.filter((c) => order.includes(c)), order);
  assert.ok(t.w.comments[0].startsWith(TRIAGE_HEADER));
  const thoughts = t.activities.filter((a) => a.type === "thought").map((a) => a.body);
  assert.equal(thoughts[0], started({ triageFirst: true }));
  // Each station ends its turn with a response.
  assert.deepEqual(t.activities.filter((a) => a.type === "response").map((a) => a.body).slice(0, 2), [TRIAGED_IMPLEMENTING, IMPLEMENTED]);
  assert.equal(t.w.triageInput?.branch, "factory-triage");
  assert.match(t.w.triageInput!.prompt, /Please `!id` \$\(id\)/);
  assert.equal(t.w.agentInput?.branch, BRANCH);
  assert.ok(t.w.agentInput!.prompt.includes("Do it."));
  assert.deepEqual(t.logs, ["::group::Triage", "running triage", "::endgroup::",
    "::group::Implement and review", "running the agent", "running the reviewer", "::endgroup::",
    "::group::Pull request", "running the PR writer", "::endgroup::", "pushing", "opening the pull request"]);
  fixedLogs(t);
});

for (const [kind, result, type, cleared, body] of [
  ["needs-info", { status: "needs-info", notes: "Notes.", questions: "Which one?" }, "elicitation", false,
    say({ kind: "needs-info", questions: "Which one?" })],
  ["human", { status: "human", brief: "## Agent Brief\nBig.", reason: "It needs a design call." }, "response", true,
    say({ kind: "human", reason: "It needs a design call." })],
  ["wontfix", { status: "wontfix", why: "already-implemented", explanation: "It exists in billing." }, "response", true,
    say({ kind: "wontfix", why: "already-implemented", explanation: "It exists in billing." })],
  ["wontfix", { status: "wontfix", why: "cannot-reproduce", explanation: "Tried it; works." }, "response", true,
    say({ kind: "wontfix", why: "cannot-reproduce", explanation: "Tried it; works." })],
] as const) {
  test(`triage ${kind}${"why" in result ? ` (${result.why})` : ""}: comment, ${type}, state restored, nothing pushed`, async () => {
    const t = world(); untriaged(t);
    t.w.triage = async () => result;
    assert.equal(await t.run(), kind);
    assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:todo", ...(cleared ? ["clearDelegate"] : []), type, "save:true"]);
    assert.ok(t.w.comments[0].startsWith(TRIAGE_HEADER));
    assert.equal(t.last().type, type);
    assert.equal(t.last().body, body);
    assert.equal(t.w.ticket.state, TODO);
    assert.equal(t.w.ticket.delegateId, cleared ? null : ME);
    notImplemented(t);
    assert.equal(t.saved.at(-1)!.reported, true);
    fixedLogs(t);
  });
}

test("started in Backlog, needs-info: back to Backlog", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = BACKLOG;
  t.w.triage = async () => ({ status: "needs-info", notes: "Notes.", questions: "Which one?" });
  assert.equal(await t.run(), "needs-info");
  assert.equal(t.w.ticket.state, BACKLOG);
  assert.equal(t.saved[0].todoStateId, "backlog");
  fixedLogs(t);
});

test("triage malformed (runTriage rejects): failed, no push, error with run URL", async () => {
  const t = world(); untriaged(t);
  t.w.triage = async () => { throw new Error("secret agent text"); };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...TRIAGE_START, "state:todo", "error", "save:true"]);
  assert.equal(t.last().body, failure(FAILED.runError, RUN_URL, SAFE.nothingPushed));
  assert.doesNotMatch(t.last().body, /secret/);
  // A station that throws still closes its log section.
  assert.deepEqual(t.logs, ["::group::Triage", "running triage", "::endgroup::", "the run"]);
  fixedLogs(t);
});

test("stop during triage: aborted, stopped, delegate removed", async () => {
  const t = world(); untriaged(t);
  t.w.triage = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...TRIAGE_START, "state:todo", "clearDelegate", "response", "save:true"]);
  assert.equal(t.last().body, STOPPED);
  fixedLogs(t);
});

test("triage runs out of time after 30 minutes", async () => {
  const t = world(); untriaged(t);
  t.w.triage = async () => {
    await t.advance(29 * MIN);
    assert.equal(t.w.agentSignal?.aborted, false);
    return t.w.untilAborted(2 * MIN);
  };
  assert.equal(await t.run(), "failed");
  assert.equal(t.last().type, "error");
  notImplemented(t);
  fixedLogs(t);
});

test("triage comment failing for needs-info is best-effort", async () => {
  const t = world(); untriaged(t);
  const lines: string[] = [];
  t.deps.log = (step, err) => { lines.push(err === undefined ? step : `${step} failed: ${describeError(err)}`); };
  t.w.triage = async () => ({ status: "needs-info", notes: "Notes.", questions: "Which one?" });
  t.w.fail.add("comment");
  assert.equal(await t.run(), "needs-info");
  assert.ok(lines.includes("posting the triage comment failed: Error"));
  for (const l of lines) assert.ok(STEPS.has(l) || STEPS.has(l.replace(/ failed: Error$/, "")), `unexpected log: ${l}`);
  assert.equal(t.last().type, "elicitation");
});

test("triage ready, posting the brief fails: failed, no implement", async () => {
  const t = world(); untriaged(t);
  t.w.fail.add("comment");
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:todo", "error", "save:true"]);
  assert.match(t.last().body, /actions\/runs\/1/);
  assert.doesNotMatch(t.last().body, /secret/);
  fixedLogs(t);
});

for (const [status, result] of [
  ["ready", { status: "ready", brief: "## Agent Brief\nDo it." }],
  ["needs-info", { status: "needs-info", notes: "Notes.", questions: "Which one?" }],
] as const) {
  test(`a stop from a poll still in flight as triage finishes ${status}: stopped, no implement`, async () => {
    const t = world(); untriaged(t);
    const real = t.deps.linear.getSession;
    let releasePoll = () => {};
    t.w.triage = async () => {
      // The poll sees the stop but answers only after triage has returned.
      t.deps.linear.getSession = async (id) => {
        const seen = { ...(await real(id)), stopRequestedAt: "2026-12-01T10:00:30.000Z" };
        await new Promise<void>((r) => { releasePoll = r; });
        return seen;
      };
      await t.advance(MIN);
      t.deps.linear.getSession = real;
      return result;
    };
    const realComment = t.deps.linear.postComment;
    t.deps.linear.postComment = async (id, body) => {
      releasePoll();
      await new Promise((r) => setImmediate(r));
      return realComment(id, body);
    };
    assert.equal(await t.run(), "stopped");
    assert.equal(t.last().body, STOPPED);
    assert.ok(t.calls.includes("clearDelegate"));
    for (const c of ["agent", `prepare:${BRANCH}`]) assert.ok(!t.calls.includes(c), c);
    assert.ok(!t.calls.some((c) => c.startsWith("push:")));
    fixedLogs(t);
  });
}

test("triage ready, stop arrives while the brief is written: stopped, no implement", async () => {
  const t = world(); untriaged(t);
  const realComment = t.deps.linear.postComment;
  t.deps.linear.postComment = async (id, body) => {
    t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z";
    return realComment(id, body);
  };
  assert.equal(await t.run(), "stopped");
  assert.equal(t.last().body, STOPPED);
  assert.ok(t.calls.includes("clearDelegate"));
  for (const c of ["agent", `prepare:${BRANCH}`]) assert.ok(!t.calls.includes(c), c);
  assert.ok(!t.calls.some((c) => c.startsWith("push:")));
  fixedLogs(t);
});

test("triage ready, checking Linear for a stop fails: failed, no implement", async () => {
  const t = world(); untriaged(t);
  const realComment = t.deps.linear.postComment;
  t.deps.linear.postComment = async (id, body) => {
    const r = await realComment(id, body);
    t.deps.linear.getSession = async () => { throw new Error("secret detail"); };
    return r;
  };
  const lines: string[] = [];
  t.deps.log = (step) => { lines.push(step); };
  assert.equal(await t.run(), "failed");
  assert.ok(lines.includes("checking Linear"));
  for (const c of ["agent", `prepare:${BRANCH}`]) assert.ok(!t.calls.includes(c), c);
  assert.doesNotMatch(t.last().body, /secret/);
});

test("rerun after ready-then-blocked skips triage and carries the brief", async () => {
  const t = world();
  t.w.ticket.comments = [{ author: "factory", authorId: ME, authorUrl: null, body: `${TRIAGE_HEADER}\n\n## Agent Brief\nCarry this.`, createdAt: "2026-12-01T09:00:00.000Z" }];
  assert.equal(await t.run(), "done");
  assert.ok(!t.calls.includes("triage"));
  assert.ok(t.w.agentInput!.prompt.includes("## Agent Brief\nCarry this."));
  fixedLogs(t);
});

// --- propose, Triage graduation, design label, delegate clearing ---

test("untriaged propose from Triage: posts proposal, graduates to Backlog, keeps delegate, elicitation, no implement", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = TRIAGE;
  t.w.triage = async () => ({ status: "propose", brief: "## Design Proposal\nUse X.", proposal: "We should use X." });
  assert.equal(await t.run(), "propose");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:backlog", "elicitation", "save:true"]);
  assert.ok(t.w.comments[0].startsWith(`${TRIAGE_HEADER}\n\n## Design Proposal`));
  assert.equal(t.w.ticket.state, BACKLOG);
  assert.equal(t.w.ticket.delegateId, ME);
  assert.equal(t.last().type, "elicitation");
  assert.equal(t.last().body, say({ kind: "propose", proposal: "We should use X." }));
  notImplemented(t);
  assert.equal(t.saved.at(-1)!.reported, true);
  fixedLogs(t);
});

test("design label overrides already-triaged Agent Brief and coerces ready to propose", async () => {
  const t = world();
  t.w.ticket.state = TRIAGE;
  t.w.ticket.labels.push({ id: "l-design", name: "design", parent: null });
  t.w.triage = async () => ({ status: "ready", brief: "**Summary:** Use X.\nDetails." });
  assert.equal(await t.run(), "propose");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "removeLabel:l-design", "state:backlog", "elicitation", "save:true"]);
  assert.ok(t.w.comments[0].startsWith(`${TRIAGE_HEADER}\n\n## Design Proposal`));
  assert.equal(t.w.ticket.state, BACKLOG);
  assert.equal(t.w.ticket.delegateId, ME);
  assert.equal(t.w.ticket.labels.some((l) => l.name === "design"), false);
  assert.equal(t.last().type, "elicitation");
  assert.equal(t.last().body, say({ kind: "propose", proposal: "Use X." }));
  notImplemented(t);
  fixedLogs(t);
});

test("design label removal failure is non-fatal: still returns propose and posts elicitation", async () => {
  const t = world();
  t.w.ticket.state = TRIAGE;
  t.w.ticket.labels.push({ id: "l-design", name: "design", parent: null });
  t.w.fail.add("removeLabel");
  t.w.triage = async () => ({ status: "propose", brief: "## Design Proposal\nUse X.", proposal: "We should use X." });
  assert.equal(await t.run(), "propose");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "removeLabel:l-design", "state:backlog", "elicitation", "save:true"]);
  assert.equal(t.last().type, "elicitation");
  assert.ok(t.logs.includes("removing the design label"));
  notImplemented(t);
  fixedLogs(t);
});

test("needs-info started in Triage: stays in Triage and keeps delegate", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = TRIAGE;
  t.w.triage = async () => ({ status: "needs-info", notes: "Notes.", questions: "Which one?" });
  assert.equal(await t.run(), "needs-info");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:triage", "elicitation", "save:true"]);
  assert.equal(t.w.ticket.state, TRIAGE);
  assert.equal(t.w.ticket.delegateId, ME);
  notImplemented(t);
  fixedLogs(t);
});

test("human started in Triage: graduates to Backlog, clears delegate before response, no ready-for-agent mention", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = TRIAGE;
  t.w.triage = async () => ({ status: "human", brief: "## Agent Brief\nBig.", reason: "It needs a design call." });
  assert.equal(await t.run(), "human");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:backlog", "clearDelegate", "response", "save:true"]);
  assert.equal(t.w.ticket.state, BACKLOG);
  assert.equal(t.w.ticket.delegateId, null);
  assert.equal(t.last().type, "response");
  assert.ok(!t.last().body.includes("ready-for-agent"));
  assert.equal(t.last().body, say({ kind: "human", reason: "It needs a design call." }));
  notImplemented(t);
  fixedLogs(t);
});

for (const why of ["rejected", "cannot-reproduce"] as const) {
  test(`wontfix (${why}) started in Triage: graduates to Backlog, clears delegate before response`, async () => {
    const t = world(); untriaged(t);
    t.w.ticket.state = TRIAGE;
    t.w.triage = async () => ({ status: "wontfix", why, explanation: "Out of scope." });
    assert.equal(await t.run(), "wontfix");
    assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:backlog", "clearDelegate", "response", "save:true"]);
    assert.equal(t.w.ticket.state, BACKLOG);
    assert.equal(t.w.ticket.delegateId, null);
    assert.equal(t.last().type, "response");
    assert.equal(t.last().body, say({ kind: "wontfix", why, explanation: "Out of scope." }));
    notImplemented(t);
    fixedLogs(t);
  });
}

test("propose started in Todo: returns to Todo, not Backlog", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = TODO;
  t.w.triage = async () => ({ status: "propose", brief: "## Design Proposal\nUse X.", proposal: "We should use X." });
  assert.equal(await t.run(), "propose");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:todo", "elicitation", "save:true"]);
  assert.equal(t.w.ticket.state, TODO);
  assert.equal(t.w.ticket.delegateId, ME);
  notImplemented(t);
  fixedLogs(t);
});

test("stopped started in Triage: restores Triage, does not graduate", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = TRIAGE;
  t.w.triage = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...TRIAGE_START, "state:triage", "clearDelegate", "response", "save:true"]);
  assert.equal(t.w.ticket.state, TRIAGE);
  fixedLogs(t);
});

test("failed started in Triage: restores Triage, does not graduate", async () => {
  const t = world(); untriaged(t);
  t.w.ticket.state = TRIAGE;
  t.w.triage = async () => { throw new Error("secret agent text"); };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...TRIAGE_START, "state:triage", "error", "save:true"]);
  assert.equal(t.w.ticket.state, TRIAGE);
  fixedLogs(t);
});

// --- a follow-up on a ticket In Review ---

// A finished run left the ticket In Review with an open PR; a person asks for more.
const followUp = () => {
  const t = world();
  t.w.ticket.state = IN_REVIEW;
  t.w.pr = { number: 5, state: "OPEN" };
  return t;
};

test("follow-up from In Review, done: updates the open PR and ends In Review", async () => {
  const t = followUp();
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...REVIEWED, `push:${BRANCH}`, "update:5", "link", "state:rev", "response", "save:true"]);
  assert.equal(t.saved[0].todoStateId, "rev");
  assert.equal(t.w.ticket.state, IN_REVIEW);
});

test("follow-up from In Review, failed: back to In Review", async () => {
  const t = followUp();
  t.w.agent = async () => { throw new Error("x"); };
  assert.equal(await t.run(), "failed");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:rev", "error", "save:true"]);
  assert.equal(t.w.ticket.state, IN_REVIEW);
});

test("follow-up from In Review, stopped: back to In Review", async () => {
  const t = followUp();
  t.w.agent = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  assert.equal(await t.run(), "stopped");
  assert.deepEqual(t.calls, [...START, `push:${BRANCH}`, "state:rev", "clearDelegate", "response", "save:true"]);
  assert.equal(t.w.ticket.state, IN_REVIEW);
});

test("follow-up from In Review, propose: back to In Review", async () => {
  const t = followUp(); untriaged(t);
  t.w.triage = async () => ({ status: "propose", brief: "## Design Proposal\nUse X.", proposal: "We should use X." });
  assert.equal(await t.run(), "propose");
  assert.deepEqual(t.calls, [...TRIAGE_START, "comment", "state:rev", "elicitation", "save:true"]);
  assert.equal(t.w.ticket.state, IN_REVIEW);
  notImplemented(t);
});

test("In Progress at start: skipped, a run may hold it", async () => {
  const t = followUp();
  t.w.ticket.state = IN_PROGRESS;
  assert.equal(await t.run(), "skipped");
  assert.deepEqual(t.calls, []);
});

// --- one sandbox per job ---

// The stations bound to a real session over a fake sandbox, run as main.ts runs a job.
// The sandbox plays the agent: each station answers through the world's own fake, as <result> tags.
// Stations share models (review with implement, the PR writer with triage), so those two are told apart by their prompts.
function inSandbox(t: ReturnType<typeof world>) {
  const sb = { creates: [] as string[], runs: [] as string[], checkouts: [] as string[], closes: 0 };
  const box: Box = {
    run: async ({ model, prompt, signal }) => {
      t.w.agentSignal = signal;
      const station = prompt.startsWith("Review the change") ? "review" : prompt.startsWith("Write the pull request") ? "pr"
        : model === TRIAGE_MODEL ? "triage" : model === IMPLEMENT_MODEL ? "implement" : model;
      sb.runs.push(station);
      t.w.calls.push({ triage: "triage", implement: "agent", review: "review", pr: "write-pr" }[station] ?? station);
      const r = station === "triage" ? await t.w.triage() : station === "review" ? await t.w.review()
        : station === "pr" ? t.w.prText : await t.w.agent();
      return { stdout: `Working.\n<result>${JSON.stringify(r)}</result>` };
    },
    exec: async (c) => {
      const to = /checkout -q '(.*)' --/.exec(c)?.[1];
      if (to) sb.checkouts.push(to);
      return { stdout: c.includes("rev-parse") ? `${sb.checkouts.at(-1)}\n` : "", stderr: "", exitCode: 0 };
    },
    close: async () => { sb.closes++; return {}; },
  };
  const session = createJobSandbox({
    open: async (branch) => { sb.creates.push(branch); return box; },
    now: t.deps.now, log: t.deps.log,
  });
  Object.assign(t.deps, stationsIn(session));
  return { sb, run: () => withSandbox(session, () => t.run()) };
}
const timings = (t: ReturnType<typeof world>) => t.logs.filter((l) => / took \d+\.\ds$/.test(l));

test("sandbox: triage, implement, review and the PR writer install once and share the sandbox, closed once", async () => {
  const t = world(); untriaged(t);
  const s = inSandbox(t);
  assert.equal(await s.run(), "done");
  assert.deepEqual(s.sb, { creates: ["factory-triage"], runs: ["triage", "implement", "review", "pr"], checkouts: [BRANCH, BRANCH, BRANCH], closes: 1 });
  // The host prepares the ticket branch between triage and implement; review and the PR writer stay on it, then the PR.
  const order = ["prepare:factory-triage", "triage", "comment", `prepare:${BRANCH}`, "agent", "review", "write-pr", `push:${BRANCH}`, "create"];
  assert.deepEqual(t.calls.filter((c) => order.includes(c)), order);
  assert.equal(t.w.prArgs[0].title, "Title");
  assert.deepEqual(timings(t), ["creating the sandbox took 0.0s", "triage took 0.0s", "switching stations took 0.0s",
    "implement took 0.0s", "switching stations took 0.0s", "review took 0.0s", "switching stations took 0.0s", "pr took 0.0s",
    "closing the sandbox took 0.0s"]);
  for (const l of t.logs) assert.ok(!l.includes("abc-1") && !l.includes("Add it") && !l.includes("Working"), l);
});

test("sandbox: an already-triaged ticket still makes one sandbox, on the ticket branch", async () => {
  const t = world();
  const s = inSandbox(t);
  assert.equal(await s.run(), "done");
  assert.deepEqual(s.sb, { creates: [BRANCH], runs: ["implement", "review", "pr"], checkouts: [BRANCH, BRANCH], closes: 1 });
});

test("sandbox: a run that ends at triage, or stops after it, makes exactly one", async () => {
  const proposes = world(); untriaged(proposes);
  proposes.w.triage = async () => ({ status: "propose", brief: "## Design Proposal\nUse X.", proposal: "Use X." });
  const stops = world(); untriaged(stops);
  const realComment = stops.deps.linear.postComment;
  stops.deps.linear.postComment = async (id, body) => { stops.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return realComment(id, body); };
  for (const [t, result] of [[proposes, "propose"], [stops, "stopped"]] as const) {
    const s = inSandbox(t);
    assert.equal(await s.run(), result);
    assert.deepEqual(s.sb, { creates: ["factory-triage"], runs: ["triage"], checkouts: [], closes: 1 });
  }
});

test("sandbox: a job that never reaches an agent makes none", async () => {
  const t = world();
  t.w.ticket.state = IN_PROGRESS;
  const s = inSandbox(t);
  assert.equal(await s.run(), "skipped");
  assert.deepEqual(s.sb, { creates: [], runs: [], checkouts: [], closes: 0 });
});

test("sandbox: closed once when a station throws, is stopped, or times out", async () => {
  const throws = world(); throws.w.agent = async () => { throw new Error("secret agent text"); };
  const bad = world(); bad.w.agent = async () => ({ status: "nope" }) as never;
  const stopped = world(); stopped.w.agent = async () => { stopped.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return stopped.w.untilAborted(MIN); };
  const timesOut = world(); timesOut.w.agent = async () => timesOut.w.untilAborted(121 * MIN);
  const failed: string[] = [];
  bad.deps.log = (step, err) => { if (err !== undefined) failed.push(`${step} failed: ${describeError(err)}`); };
  for (const [t, result] of [[throws, "failed"], [bad, "failed"], [stopped, "stopped"], [timesOut, "failed"]] as const) {
    const s = inSandbox(t);
    assert.equal(await s.run(), result);
    assert.equal(s.sb.closes, 1);
    assert.equal(s.sb.creates.length, 1);
  }
  assert.deepEqual(failed, ["the run failed: StructuredOutputError: Structured output tag <result> failed schema validation"]);
});

// --- progress in the session ---

type Status = "pending" | "inProgress" | "completed" | "canceled";
const P = TICKET_PLAN;
const checklist = (triage: Status, implement: Status, push: Status, pr: Status) => [
  { content: P.triage, status: triage }, { content: P.implement, status: implement },
  { content: P.push, status: push }, { content: P.pr, status: pr },
];

test("progress: a triaged ticket's checklist skips triage, completes each step, and the PR is a link", async () => {
  const t = world();
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.plans, [
    checklist("canceled", "inProgress", "pending", "pending"),
    checklist("canceled", "completed", "pending", "pending"),
    // The PR step starts with the PR writer, before the push.
    checklist("canceled", "completed", "pending", "inProgress"),
    checklist("canceled", "completed", "inProgress", "inProgress"),
    checklist("canceled", "completed", "completed", "inProgress"),
    checklist("canceled", "completed", "completed", "completed"),
  ]);
  assert.deepEqual(t.w.links, [`${LINK.run} ${RUN_URL}`, `${LINK.pr} ${PR_URL}`]);
  assert.deepEqual(t.w.summaries, ["Add it"]);
});

test("progress: a ticket that needs triage runs every step", async () => {
  const t = world(); untriaged(t);
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.plans[0], checklist("inProgress", "pending", "pending", "pending"));
  assert.deepEqual(t.w.plans[2], checklist("completed", "inProgress", "pending", "pending"));
  assert.deepEqual(t.w.plans.at(-1), checklist("completed", "completed", "completed", "completed"));
});

test("progress: no new commits to push: Push is canceled, the PR still completes", async () => {
  const t = world();
  Object.assign(t.w, { exists: true, newCommits: 0, ahead: 2 });
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.plans.at(-1), checklist("canceled", "completed", "canceled", "completed"));
});

for (const [name, setup, outcome, last] of [
  ["stop", (t: ReturnType<typeof world>) => {
    t.w.agent = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return t.w.untilAborted(MIN); };
  }, "stopped", checklist("canceled", "canceled", "canceled", "canceled")],
  ["failure", (t: ReturnType<typeof world>) => { t.w.agent = async () => { throw new Error("boom"); }; },
    "failed", checklist("canceled", "canceled", "canceled", "canceled")],
  ["push failure", (t: ReturnType<typeof world>) => { t.w.fail.add("push"); },
    "failed", checklist("canceled", "completed", "canceled", "canceled")],
  ["PR failure", (t: ReturnType<typeof world>) => { t.w.fail.add("create"); },
    "failed", checklist("canceled", "completed", "completed", "canceled")],
  ["wontfix", (t: ReturnType<typeof world>) => {
    untriaged(t);
    t.w.triage = async () => ({ status: "wontfix", why: "rejected", explanation: "No." });
  }, "wontfix", checklist("completed", "canceled", "canceled", "canceled")],
] as const) {
  test(`progress: after a ${name}, every step left is canceled before the closing message`, async () => {
    const t = world(); setup(t);
    assert.equal(await t.run(), outcome);
    assert.deepEqual(t.w.plans.at(-1), last);
    assert.ok(!t.w.links.some((l) => l.startsWith(LINK.pr)));
  });
}

test("progress: the live line posts at most once per 20-second window, the latest event, ephemeral and redacted", async () => {
  const t = world();
  t.w.agent = async () => {
    t.deps.progress.live(assistant(use("Read", { file_path: "src/a.ts" })));
    t.deps.progress.live(assistant(use("Edit", { file_path: "src/b.ts" })));
    t.deps.progress.live(assistant(use("Bash", { command: "echo sk-ant-SECRET && npm test" })));
    await new Promise((r) => setImmediate(r));
    await t.advance(MIN);
    return doneResult;
  };
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.actions.map(({ at, ...a }) => [at - T0, a]), [
    [0, { action: LIVE.read, parameter: "src/a.ts", ephemeral: true }],
    [MIN, { action: LIVE.run, parameter: "echo [redacted] && npm test", ephemeral: true }],
  ]);
});

test("progress: a live line still waiting when the agent ends is dropped, so the milestone ends the turn", async () => {
  const t = world();
  t.w.agent = async () => {
    t.deps.progress.live(assistant(use("Read", { file_path: "src/a.ts" })));
    t.deps.progress.live(assistant(use("Read", { file_path: "src/b.ts" })));
    return doneResult;
  };
  assert.equal(await t.run(), "done");
  await t.advance(MIN);
  assert.deepEqual(t.w.actions.map((a) => a.parameter), ["src/a.ts"]);
  assert.equal(t.timers.size, 0);
});

test("progress: every progress call failing never changes the run, and logs fixed step names only", async () => {
  const t = world(); untriaged(t);
  for (const f of ["plan", "summary", "action", "thought", "link"]) t.w.fail.add(f);
  const real = t.deps.linear.postActivity;
  t.deps.linear.postActivity = async (s, a) => {
    if (a.body === TRIAGED_IMPLEMENTING || a.body === IMPLEMENTED) throw new Error("secret");
    return real(s, a);
  };
  t.w.agent = async () => {
    t.deps.progress.live(assistant(use("Read", { file_path: "src/a.ts" })));
    await t.advance(25 * MIN);
    return doneResult;
  };
  assert.equal(await t.run(), "done");
  assert.equal(t.last().body, say({ kind: "done", summary: withReview("Summary.", APPROVED) }, { prUrl: PR_URL }));
  for (const l of t.logs) assert.doesNotMatch(l, /secret/);
  for (const step of ["setting the summary", "updating the checklist", "posting progress", "posting a milestone", "posting the live line", "posting a check-in"])
    assert.ok(t.logs.includes(step), step);
});
