import { z } from "zod";
import { addLink, getSession, postActivity } from "./agent-session.ts";
import { checkConditions, hasReadyLabel, READY_LABEL, sameRepo } from "./conditions.ts";
import type { DispatchPayload } from "./github-app.ts";
import { addEyes, addLabel, appUserId, clearDelegate, getTicket, leftStartedAfter, pickStates, postComment, setState, type Gql, type Ticket } from "./linear.ts";
import { chooseBranch, decideOutcome, type Outcome, type resultSchema } from "./outcome.ts";
import { buildPrompt } from "./prompt.ts";
import { TRIAGE_BRANCH, triageComment, type TriageResult } from "./triage.ts";

const MINUTE = 60_000;
export const AGENT_TIMEOUT_MS = 120 * MINUTE;
export const TRIAGE_TIMEOUT_MS = 30 * MINUTE;
const WATCH_MS = MINUTE;
const PR_SETTING = "If this is the first run, check that Settings › Actions › General › Allow GitHub Actions to create and approve pull requests is on.";
const CI_NOTE = "CI on this pull request waits for approval: the GitHub App token could not be made. Check the repository's FACTORY_APP_ID and FACTORY_APP_PRIVATE_KEY secrets, and that the App has the Pull requests (Read and write) permission, accepted on its installation. The run's log shows which failed.";
const PROGRESS_MS = 9 * MINUTE; // Linear needs one at least every 10.
const LABEL_MISSING = 'Triage found the ticket ready, but this workspace has no "ready-for-agent" label. Create it in Linear, then reply.';
const LABEL_NOT_ON_TICKET = 'Triage found the ticket ready, but the "ready-for-agent" label is not on it.';

export const payloadSchema = z.object({
  issueId: z.uuid(),
  issueIdentifier: z.string(),
  sessionId: z.uuid(),
  requestedAt: z.iso.datetime({ offset: true }),
});

export const runStateSchema = z.object({
  issueId: z.string(),
  sessionId: z.string(),
  todoStateId: z.string(),
  inProgressStateId: z.string().nullable(),
  reported: z.boolean(),
});
export type RunState = z.infer<typeof runStateSchema>;

type Result = z.infer<typeof resultSchema>;
type AgentInput = { branch: string; prompt: string; setup: string; signal: AbortSignal };

// Task 4's functions with the client filled in.
export const bindLinear = (gql: Gql) => ({
  appUserId: () => appUserId(gql),
  getTicket: (issueId: string) => getTicket(gql, issueId),
  getSession: (sessionId: string) => getSession(gql, sessionId),
  leftStartedAfter: (issueId: string, since: string) => leftStartedAfter(gql, issueId, since),
  setState: (issueId: string, stateId: string) => setState(gql, issueId, stateId),
  clearDelegate: (issueId: string) => clearDelegate(gql, issueId),
  addEyes: (issueId: string) => addEyes(gql, issueId),
  postComment: (issueId: string, body: string) => postComment(gql, issueId, body),
  addLabel: (issueId: string, name: string) => addLabel(gql, issueId, name),
  addLink: (sessionId: string, label: string, url: string) => addLink(gql, sessionId, label, url),
  postActivity: (sessionId: string, a: Parameters<typeof postActivity>[2]) => postActivity(gql, sessionId, a),
});
type Linear = ReturnType<typeof bindLinear>;

export type RunDeps = {
  linear: Linear;
  git: {
    lookBranch: Parameters<typeof chooseBranch>[1];
    prepareBranch(choice: ReturnType<typeof chooseBranch>): Promise<string>;
    // A null start counts from the default branch.
    countCommits(start: string | null, branch: string): Promise<number>;
    push(branch: string, token?: string): Promise<void>;
  };
  pr: {
    create(a: { branch: string; title: string; body: string }, token?: string): Promise<string>;
    update(n: number, a: { title: string; body: string }, token?: string): Promise<string>;
  };
  // Opt-in: a token for the push and PR of a finished run, so the PR's CI runs without approval.
  appToken?: () => Promise<string>;
  runAgent(a: AgentInput): Promise<Result>;
  runTriage(a: AgentInput): Promise<TriageResult>;
  state: { write(s: RunState): void };
  setup: string;
  repo: string;
  runUrl: string;
  now(): number;
  every(ms: number, fn: () => void): () => void;
  // Must print the step and the error's class only; errors can carry ticket text.
  log(step: string, err?: unknown): void;
};

// Moves the ticket only if it is still where the run put it, so a person's move stands.
async function leaveInProgress(linear: Pick<Linear, "getTicket" | "setState">, state: RunState, to: string) {
  if (!state.inProgressStateId) return;
  const { state: current } = await linear.getTicket(state.issueId);
  if (current.id === state.inProgressStateId) await linear.setState(state.issueId, to);
}

export async function runTicket(
  payload: DispatchPayload, deps: RunDeps,
): Promise<"done" | "skipped" | "blocked" | "stopped" | "failed" | "needs-info" | "human" | "wontfix"> {
  const { linear, git, pr } = deps;
  const { issueId, sessionId, requestedAt } = payload;

  const bestEffort = async (step: string, write: Promise<void>) => {
    try { await write; } catch (err) { deps.log(step, err); }
  };
  // Sessions are reused, so an older stop or dismissal belongs to an earlier run.
  const afterRequest = (at: string | null) => at !== null && Date.parse(at) > Date.parse(requestedAt);
  const sessionStopped = (s: Awaited<ReturnType<Linear["getSession"]>>) =>
    afterRequest(s.dismissedAt) || afterRequest(s.stopRequestedAt);

  // Linear holds replies written during a run and delivers them after the closing message.
  // Without the delegate, such a reply cannot restart a stopped run.
  const removeDelegate = async () => {
    if ((await linear.getTicket(issueId)).delegateId === me) await linear.clearDelegate(issueId);
  };

  const [me, ticket, session] = await Promise.all([
    linear.appUserId(), linear.getTicket(issueId), linear.getSession(sessionId),
  ]);
  const check = checkConditions({ ...ticket, stateType: ticket.state.type }, me);
  // Public log: fixed text only, nothing from the ticket.
  const skip = (why: string) => { deps.log(`skipped: ${why}`); return "skipped" as const; };
  if (!check.ok) return skip(check.missing.join(" "));
  if (!sameRepo(check.repo, deps.repo)) return skip("the repo label names another repository");
  if (await linear.leftStartedAfter(issueId, requestedAt)) return skip("this request is older than the last run's end");
  if (sessionStopped(session)) {
    try {
      await removeDelegate();
      await linear.postActivity(sessionId, closing({ kind: "stopped" }, "", "", deps.runUrl));
    } catch (err) {
      deps.log("reporting", err);
      return "failed"; // nothing was reported, so cleanup tries.
    }
    return "stopped";
  }

  const { inProgress, inReview } = pickStates(ticket.teamStates);
  const state: RunState = {
    issueId, sessionId, todoStateId: ticket.state.id, inProgressStateId: inProgress?.id ?? null, reported: false,
  };
  deps.state.write(state);

  const isStopped = async () => {
    const [t, s] = await Promise.all([linear.getTicket(issueId), linear.getSession(sessionId)]);
    return t.delegateId !== me || t.state.id !== (inProgress ?? ticket.state).id || sessionStopped(s);
  };

  let stopped = false;
  async function watchAgent<T>(
    branch: string, prompt: string, limitMs: number, agent: (a: AgentInput) => Promise<T>,
  ): Promise<T> {
    const abort = new AbortController();
    const startedAt = deps.now();
    const stopWatch = deps.every(WATCH_MS, () => {
      if (deps.now() - startedAt >= limitMs) abort.abort();
      isStopped().then((stop) => { if (stop) { stopped = true; abort.abort(); } }, (err) => deps.log("checking Linear", err));
    });
    const stopProgress = deps.every(PROGRESS_MS, () => {
      const minutes = Math.floor((deps.now() - startedAt) / MINUTE);
      void bestEffort("posting progress", linear.postActivity(sessionId,
        { type: "thought", body: `Still working (${minutes} minutes).`, ephemeral: true }));
    });
    try {
      const result = await agent({ branch, prompt, setup: deps.setup, signal: abort.signal });
      abort.signal.throwIfAborted();
      return result;
    } finally {
      stopWatch();
      stopProgress();
    }
  }

  // Returns the re-read ticket to implement, or the outcome that ends the run here.
  // Triage works on its own branch, which is never pushed.
  async function triagePass(): Promise<Ticket | Outcome> {
    await git.prepareBranch({ branch: TRIAGE_BRANCH, continueFrom: false, openPr: null });
    deps.log("running triage");
    const r = await watchAgent(
      TRIAGE_BRANCH, buildPrompt("triage", ticket, session.messages, me), TRIAGE_TIMEOUT_MS, deps.runTriage);
    if (r.status !== "ready") {
      await bestEffort("posting the triage comment", linear.postComment(issueId, triageComment(r)));
      if (r.status === "needs-info") return { kind: "needs-info", questions: r.questions };
      if (r.status === "human") return { kind: "human", reason: r.reason };
      return { kind: "wontfix", explanation: r.explanation };
    }
    await linear.postComment(issueId, triageComment(r));
    if (!(await linear.addLabel(issueId, READY_LABEL))) return { kind: "failed", reason: LABEL_MISSING };
    // Label only: the ticket is In Progress now, so the full conditions would refuse it.
    const fresh = await linear.getTicket(issueId);
    if (!hasReadyLabel(fresh.labels)) return { kind: "failed", reason: LABEL_NOT_ON_TICKET };
    await bestEffort("posting the hand-off", linear.postActivity(sessionId, { type: "thought", body: "Triaged; implementing." }));
    return fresh;
  }

  let triageEnd: Outcome | undefined;
  let choice: ReturnType<typeof chooseBranch> | undefined;
  let start: string | undefined;
  let result: Result | undefined;
  let error = false;
  let newCommits = 0;
  let toDeliver = 0;
  try {
    await bestEffort("adding the reaction", linear.addEyes(issueId));
    if (inProgress) await linear.setState(issueId, inProgress.id);
    await bestEffort("adding the run link", linear.addLink(sessionId, "Run", deps.runUrl));
    await bestEffort("posting the start", linear.postActivity(sessionId,
      { type: "thought", body: check.ready ? "Started." : "Started. Triaging first." }));
    let toImplement = ticket;
    if (!check.ready) {
      const t = await triagePass();
      if ("kind" in t) triageEnd = t;
      else {
        toImplement = t;
        // A stop that arrived while the brief and label were written must skip the implement sandbox.
        try { if (await isStopped()) stopped = true; } catch (err) { error = true; deps.log("checking Linear", err); }
      }
    }
    if (!triageEnd && !stopped && !error) {
      choice = chooseBranch(ticket.branchName, git.lookBranch);
      start = await git.prepareBranch(choice);
      deps.log("running the agent");
      result = await watchAgent(choice.branch,
        buildPrompt("implement", toImplement, session.messages, me), AGENT_TIMEOUT_MS, deps.runAgent);
    }
  } catch (err) {
    error = true;
    deps.log("the run", err);
  }
  if (start !== undefined && choice) {
    // Without this answer a PR could be opened against the person's wish, so it counts as an error.
    try { if (await isStopped()) stopped = true; } catch (err) { error = true; deps.log("checking Linear", err); }
    try {
      toDeliver = newCommits = await git.countCommits(start, choice.branch);
      // Work an earlier run pushed without a PR is still to be delivered.
      if (choice.continueFrom && choice.openPr === null) toDeliver = await git.countCommits(null, choice.branch);
    } catch (err) { error = true; deps.log("counting commits", err); }
  }

  // A stop the watch saw while triage finished still wins.
  let outcome: Outcome = triageEnd && !stopped ? triageEnd : decideOutcome({ stopped, error, result, commits: toDeliver });
  let note = "";
  let ciNote = "";
  let token: string | undefined;
  if (outcome.kind === "done" && deps.appToken) {
    try { token = await deps.appToken(); } catch (err) {
      deps.log("making the App token", err);
      ciNote = CI_NOTE;
    }
  }
  if (newCommits > 0) {
    try {
      deps.log("pushing");
      await git.push(choice!.branch, token);
    } catch (err) {
      deps.log("pushing", err);
      if (outcome.kind === "done") outcome = { kind: "failed", reason: "The commits could not be pushed." };
      else note = "The partial work could not be pushed.";
    }
  }
  let prUrl = "";
  if (outcome.kind === "done") {
    const { prTitle: title, prBody: body } = outcome;
    try {
      deps.log("opening the pull request");
      prUrl = choice!.openPr === null
        ? await pr.create({ branch: choice!.branch, title, body }, token)
        : await pr.update(choice!.openPr, { title, body }, token);
    } catch (err) {
      deps.log("opening the pull request", err);
      outcome = { kind: "failed", reason: "The commits were pushed, but the pull request could not be opened or updated." };
      if (choice!.openPr === null && !token) outcome.reason += ` ${PR_SETTING}`;
    }
  }

  try {
    const to = outcome.kind === "done" ? inReview?.id : state.todoStateId;
    if (to) await leaveInProgress(linear, state, to);
    if (outcome.kind === "stopped") await removeDelegate();
    await linear.postActivity(sessionId, closing(outcome, note, prUrl, deps.runUrl, ciNote));
    deps.state.write({ ...state, reported: true });
  } catch (err) {
    deps.log("reporting", err);
    return "failed"; // reported is still false, so cleanup tries again.
  }
  return outcome.kind;
}

function closing(outcome: Outcome, note: string, prUrl: string, runUrl: string, ciNote = ""): Parameters<Linear["postActivity"]>[1] {
  switch (outcome.kind) {
    case "done": return { type: "response", body: [outcome.summary, prUrl, ciNote].filter(Boolean).join("\n\n") };
    case "blocked": return { type: "elicitation", body: [outcome.question, note].filter(Boolean).join("\n\n") };
    case "stopped": return { type: "response", body: ["Stopped. To start again, delegate this ticket to me again.", note].filter(Boolean).join(" ") };
    case "failed": return {
      type: "error", body: [outcome.reason, note, `Run: ${runUrl}`, "Reply to try again."].filter(Boolean).join("\n\n"),
    };
    case "needs-info": return {
      type: "elicitation", body: `${outcome.questions}\n\nMy triage notes are on the ticket. Reply to triage again.`,
    };
    case "human": return {
      type: "response",
      body: `This needs a person, so I stopped after triage: ${outcome.reason}\n\nThe brief is on the ticket. To have me implement it anyway, add the ready-for-agent label and reply.`,
    };
    case "wontfix": return {
      type: "response", body: `${outcome.explanation}\n\nI left the ticket open. Reply if you want me to triage it again.`,
    };
  }
}

// Runs after a failed or cancelled job, in case runTicket could not report.
export async function cleanup(
  state: RunState | null, payload: DispatchPayload,
  deps: { linear: Pick<Linear, "getTicket" | "setState" | "postActivity">; runUrl: string },
): Promise<void> {
  if (state?.reported) return;
  try {
    if (state) await leaveInProgress(deps.linear, state, state.todoStateId);
  } finally {
    await deps.linear.postActivity(payload.sessionId, {
      type: "error", body: `The run ended before it could report a result.\n\nRun: ${deps.runUrl}\n\nReply to try again.`,
    });
  }
}
