import { z } from "zod";
import { addLink, getSession, postActivity } from "./agent-session.ts";
import { checkConditions, hasDesignLabel, sameRepo } from "./conditions.ts";
import type { DispatchPayload } from "./github-app.ts";
import { addEyes, addLabel, appUserId, clearDelegate, getChildren, getComment, getTicket, leftStartedAfter, pickStates, postComment, removeLabel, setState, type Gql } from "./linear.ts";
import { chooseBranch, decideOutcome, type Outcome, type resultSchema } from "./outcome.ts";
import { implement, type Work } from "./implement.ts";
import { isTriagedReady, triage, type TriageResult } from "./triage.ts";
import { createWatch } from "./watch.ts";

export const PR_SETTING = "If this is the first run, check that Settings › Actions › General › Allow GitHub Actions to create and approve pull requests is on.";
export const CI_NOTE = "CI on this pull request waits for approval: the GitHub App token could not be made. Check the repository's FACTORY_APP_ID and FACTORY_APP_PRIVATE_KEY secrets, and that the App has the Pull requests (Read and write) permission, accepted on its installation. The run's log shows which failed.";

const WORKFLOW_NOTE = "They change files in .github/workflows, which I am not allowed to push: a ticket must not be able to change what runs with the repository's secrets. Apply this patch by hand, or reply asking me to do it without changing those files.";
const PATCH_LIMIT = 30_000;

// After a failed push: why, when the cause is a workflow file, with the patch for a person to apply.
export async function workflowNote(git: Pick<RunDeps["git"], "workflowPatch">, branch: string, log: RunDeps["log"]) {
  let patch: string | null;
  try { patch = await git.workflowPatch(branch); } catch (err) { log("reading the commits", err); return ""; }
  if (patch === null) return "";
  if (patch.length > PATCH_LIMIT) return WORKFLOW_NOTE.replace("Apply this patch by hand", "The patch is too large to show here; make the change by hand");
  const fence = "`".repeat(Math.max(3, ...[...patch.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${WORKFLOW_NOTE}\n\n${fence}diff\n${patch}\n${fence}`;
}

export const payloadSchema = z.object({
  issueId: z.uuid(),
  issueIdentifier: z.string(),
  sessionId: z.uuid(),
  requestedAt: z.iso.datetime({ offset: true }),
  // A spec run's next wave: the spec's state before the run, and the tickets it set aside.
  // Ids only: this payload is a job output and a dispatch.
  spec: z.object({ priorStateId: z.uuid(), setAside: z.array(z.uuid()) }).optional(),
});
export type Payload = z.infer<typeof payloadSchema>;
export type SpecCarry = { priorStateId: string; setAside: string[] };

export const runStateSchema = z.object({
  issueId: z.string(),
  sessionId: z.string(),
  todoStateId: z.string(),
  inProgressStateId: z.string().nullable(),
  reported: z.boolean(),
  // A spec builder's ticket: the spec's session hears from the merge job, not from cleanup.
  quiet: z.boolean().optional(),
});
export type RunState = z.infer<typeof runStateSchema>;

type Result = z.infer<typeof resultSchema>;
export type AgentInput = { branch: string; prompt: string; setup: string; signal: AbortSignal };

// Task 4's functions with the client filled in.
export const bindLinear = (gql: Gql) => ({
  appUserId: () => appUserId(gql),
  getTicket: (issueId: string) => getTicket(gql, issueId),
  getChildren: (issueId: string) => getChildren(gql, issueId),
  getComment: (id: string) => getComment(gql, id),
  getSession: (sessionId: string) => getSession(gql, sessionId),
  leftStartedAfter: (issueId: string, since: string) => leftStartedAfter(gql, issueId, since),
  setState: (issueId: string, stateId: string) => setState(gql, issueId, stateId),
  clearDelegate: (issueId: string) => clearDelegate(gql, issueId),
  addEyes: (issueId: string) => addEyes(gql, issueId),
  postComment: (issueId: string, body: string) => postComment(gql, issueId, body),
  addLabel: (issueId: string, name: string) => addLabel(gql, issueId, name),
  removeLabel: (issueId: string, labelId: string) => removeLabel(gql, issueId, labelId),
  addLink: (sessionId: string, label: string, url: string) => addLink(gql, sessionId, label, url),
  postActivity: (sessionId: string, a: Parameters<typeof postActivity>[2]) => postActivity(gql, sessionId, a),
});
export type Linear = ReturnType<typeof bindLinear>;

export type RunDeps = {
  linear: Linear;
  git: {
    lookBranch: Parameters<typeof chooseBranch>[1];
    // On origin, without asking GitHub about PRs.
    exists(branch: string): boolean;
    head(branch: string): Promise<string>;
    // A new branch starts from origin's `base`, or its default branch.
    prepareBranch(choice: ReturnType<typeof chooseBranch>, base?: string): Promise<string>;
    // A null start counts from the default branch.
    countCommits(start: string | null, branch: string): Promise<number>;
    push(branch: string, token?: string): Promise<void>;
    workflowPatch(branch: string): Promise<string | null>;
    track(branch: string): Promise<void>;
    // Merges `from` into the local branch `into`; false, with nothing changed, on a conflict.
    merge(into: string, from: string, message: string): Promise<boolean>;
    trailers(branch: string): Promise<string[]>;
    contains(branch: string, ref: string): Promise<boolean>;
    deleteRemote(branch: string, token?: string): Promise<void>;
    dispatch(payload: Payload): Promise<void>;
  };
  pr: {
    create(a: { branch: string; title: string; body: string }, token?: string): Promise<string>;
    update(n: number, a: { title: string; body: string }, token?: string): Promise<string>;
  };
  // Opt-in: a token for the push and PR of a finished run, so the PR's CI runs without approval.
  appToken?: () => Promise<string>;
  runImplement(a: AgentInput): Promise<Result>;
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

// What the run hands each station: who the app is, the session so far, and its agent watch,
// which enforces the station's time limit and stops the agent when the person stops the run.
export type Kit = {
  me: string;
  messages: Awaited<ReturnType<Linear["getSession"]>>["messages"];
  watch<T>(branch: string, prompt: string, limitMs: number, agent: (a: AgentInput) => Promise<T>): Promise<T>;
  log: RunDeps["log"];
};

// Sessions are reused, so a stop or dismissal from before the request belongs to an earlier run.
export function sessionStopped(s: Pick<Awaited<ReturnType<Linear["getSession"]>>, "stopRequestedAt" | "dismissedAt">, requestedAt: string) {
  const after = (at: string | null) => at !== null && Date.parse(at) > Date.parse(requestedAt);
  return after(s.dismissedAt) || after(s.stopRequestedAt);
}

// Moves the ticket only if it is still where the run put it, so a person's move stands.
export async function leaveInProgress(
  linear: Pick<Linear, "getTicket" | "setState">, state: Pick<RunState, "issueId" | "inProgressStateId">, to: string,
) {
  if (!state.inProgressStateId) return;
  const { state: current } = await linear.getTicket(state.issueId);
  if (current.id === state.inProgressStateId) await linear.setState(state.issueId, to);
}

export async function runTicket(
  payload: DispatchPayload, deps: RunDeps,
): Promise<"done" | "skipped" | "blocked" | "stopped" | "failed" | "propose" | "needs-info" | "human" | "wontfix"> {
  const { linear, git, pr } = deps;
  const { issueId, sessionId, requestedAt } = payload;

  const bestEffort = async (step: string, write: Promise<void>) => {
    try { await write; } catch (err) { deps.log(step, err); }
  };
  const stoppedSince = (s: Awaited<ReturnType<Linear["getSession"]>>) => sessionStopped(s, requestedAt);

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
  if (stoppedSince(session)) {
    try {
      await removeDelegate();
      await linear.postActivity(sessionId, closing({ kind: "stopped" }, "", "", deps.runUrl));
    } catch (err) {
      deps.log("reporting", err);
      return "failed"; // nothing was reported, so cleanup tries.
    }
    return "stopped";
  }

  const { inProgress, inReview, triaged } = pickStates(ticket.teamStates);
  const ready = isTriagedReady(ticket.comments, me) && !hasDesignLabel(ticket.labels);
  const state: RunState = {
    issueId, sessionId, todoStateId: ticket.state.id, inProgressStateId: inProgress?.id ?? null, reported: false,
  };
  deps.state.write(state);

  const isStopped = async () => {
    const [t, s] = await Promise.all([linear.getTicket(issueId), linear.getSession(sessionId)]);
    return t.delegateId !== me || t.state.id !== (inProgress ?? ticket.state).id || stoppedSince(s);
  };

  let stopped = false;
  const watch = createWatch({ linear, sessionId, isStopped, now: deps.now, every: deps.every, log: deps.log, setup: deps.setup });
  const kit: Kit = { me, messages: session.messages, log: deps.log, watch: watch.watch };
  // Each station is one collapsible section of the Actions log.
  const section = async <T>(name: string, station: () => Promise<T>): Promise<T> => {
    deps.log(`::group::${name}`);
    try { return await station(); } finally { deps.log("::endgroup::"); }
  };

  let triageEnd: Outcome | undefined;
  let work: Work | undefined;
  let error = false;
  try {
    await bestEffort("adding the reaction", linear.addEyes(issueId));
    if (inProgress) await linear.setState(issueId, inProgress.id);
    await bestEffort("adding the run link", linear.addLink(sessionId, "Run", deps.runUrl));
    await bestEffort("posting the start", linear.postActivity(sessionId,
      { type: "thought", body: ready ? "Started." : "Started. Triaging first." }));
    let toImplement = ticket;
    if (!ready) {
      const t = await section("Triage", () => triage(ticket, kit, deps));
      if ("kind" in t) triageEnd = t;
      else {
        toImplement = t;
        await bestEffort("posting the hand-off", linear.postActivity(sessionId, { type: "thought", body: "Triaged; implementing." }));
        // A stop that arrived while the brief was written must skip the implement sandbox.
        try { if (await isStopped()) stopped = true; } catch (err) { error = true; deps.log("checking Linear", err); }
      }
    }
    stopped ||= watch.wasStopped();
    if (!triageEnd && !stopped && !error)
      work = await section("Implement", () => implement(toImplement, kit, deps, isStopped));
  } catch (err) {
    error = true;
    deps.log("the run", err);
  }
  stopped ||= watch.wasStopped();
  if (work) {
    error ||= work.error;
    stopped ||= work.stopped;
  }
  const choice = work?.choice;
  const newCommits = work?.newCommits ?? 0;

  // A stop the watch saw while triage finished still wins.
  let outcome: Outcome = triageEnd && !stopped ? triageEnd : decideOutcome({ stopped, error, result: work?.result, commits: work?.toDeliver ?? 0 });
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
      note = [note, await workflowNote(git, choice!.branch, deps.log)].filter(Boolean).join("\n\n");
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
    const graduate = ticket.state.type === "triage" ? (triaged?.id ?? state.todoStateId) : state.todoStateId;
    const to = outcome.kind === "done" ? inReview?.id
      : outcome.kind === "propose" || outcome.kind === "human" || outcome.kind === "wontfix" ? graduate
      : state.todoStateId;
    if (to) await leaveInProgress(linear, state, to);
    if (outcome.kind === "stopped" || outcome.kind === "human" || outcome.kind === "wontfix") await removeDelegate();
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
    case "propose": return {
      type: "elicitation", body: `${outcome.proposal}\n\nThe full proposal is on the ticket. Reply to approve or ask for changes.`,
    };
    case "needs-info": return {
      type: "elicitation", body: `${outcome.questions}\n\nMy triage notes are on the ticket. Reply to triage again.`,
    };
    case "human": return {
      type: "response",
      body: `This needs a person, so I stopped after triage: ${outcome.reason}\n\nThe brief is on the ticket. To have me implement it anyway, delegate it again and say so.`,
    };
    case "wontfix": return {
      type: "response", body: `${outcome.explanation}\n\nI left the ticket open. Delegate it again if you want me to reconsider.`,
    };
  }
}

// Runs after a failed or cancelled job, in case runTicket could not report.
export async function cleanup(
  state: RunState | null, payload: DispatchPayload,
  deps: { linear: Pick<Linear, "getTicket" | "setState" | "postActivity">; runUrl: string },
): Promise<void> {
  if (state?.reported) return;
  if (state?.quiet) return leaveInProgress(deps.linear, state, state.todoStateId);
  try {
    if (state) await leaveInProgress(deps.linear, state, state.todoStateId);
  } finally {
    await deps.linear.postActivity(payload.sessionId, {
      type: "error", body: `The run ended before it could report a result.\n\nRun: ${deps.runUrl}\n\nReply to try again.`,
    });
  }
}
