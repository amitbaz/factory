import type { z } from "zod";
import { checkConditions, hasDesignLabel, sameRepo } from "./conditions.ts";
import {
  CI_NOTE, PR_SETTING, bindLinear, cleanup, leaveInProgress, payloadSchema, runStateSchema,
  sessionStopped, workflowNote,
  type AgentInput, type GitDeps, type Kit, type Linear, type Payload, type PrDeps, type RunState, type SpecCarry,
} from "./foreman.ts";
import type { DispatchPayload } from "./github-app.ts";
import { pickStates } from "./linear.ts";
import { decideOutcome, type Outcome, type resultSchema } from "./outcome.ts";
import { implement, type Work } from "./stations/implement.ts";
import { isTriagedReady, triage, type TriageResult } from "./stations/triage.ts";
import { createWatch } from "./watch.ts";

export {
  CI_NOTE, PR_SETTING, bindLinear, cleanup, leaveInProgress, payloadSchema, runStateSchema,
  sessionStopped, workflowNote,
  type AgentInput, type Kit, type Linear, type Payload, type RunState, type SpecCarry,
};

type Result = z.infer<typeof resultSchema>;

export type RunDeps = {
  linear: Linear;
  git: GitDeps;
  pr: PrDeps;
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
