import type { z } from "zod";
import { checkConditions, hasDesignLabel, sameRepo } from "../conditions.ts";
import {
  leaveInProgress, sessionStopped, workflowNote,
  type AgentInput, type GitDeps, type Kit, type Linear, type PrDeps, type RunState,
} from "../foreman.ts";
import type { DispatchPayload } from "../github-app.ts";
import { pickStates } from "../linear.ts";
import { decideOutcome, type Outcome, type resultSchema } from "../outcome.ts";
import { ticketPrBody, type PrText } from "../pr-body.ts";
import type { Progress } from "../progress.ts";
import { buildPrPrompt } from "../prompt.ts";
import { PR_TIMEOUT_MS, writePr } from "../stations/pr.ts";
import type { ReviewResult } from "../stations/review.ts";
import { isTriagedReady, latestBrief, triage, type TriageResult } from "../stations/triage.ts";
import {
  CI_NOTE, FAILED, IMPLEMENTED, LINK, PR_SETTING, SAFE, TICKET_PLAN, TRIAGED_IMPLEMENTING, closing, started, withReview,
} from "../voice.ts";
import { createWatch } from "../watch.ts";
import { STEP_BUDGET_MS, buildAndReview, type Built } from "./review-loop.ts";

type Result = z.infer<typeof resultSchema>;

export type ShipTicketDeps = {
  linear: Linear;
  git: GitDeps;
  pr: PrDeps;
  // Opt-in: a token for the push and PR of a finished run, so the PR's CI runs without approval.
  appToken?: () => Promise<string>;
  runImplement(a: AgentInput): Promise<Result>;
  runTriage(a: AgentInput): Promise<TriageResult>;
  runReview(a: AgentInput): Promise<ReviewResult>;
  runPr(a: AgentInput): Promise<PrText>;
  // The session's checklist, live line and milestones; never throws.
  progress: Progress;
  state: { write(s: RunState): void };
  repo: string;
  runUrl: string;
  now(): number;
  every(ms: number, fn: () => void): () => void;
  // Must print the step and the error's class only; errors can carry ticket text.
  log(step: string, err?: unknown): void;
};

export type ShipTicketResult =
  | "done" | "skipped" | "blocked" | "stopped" | "failed" | "propose" | "needs-info" | "human" | "wontfix";

export async function shipTicket(
  payload: DispatchPayload, deps: ShipTicketDeps,
): Promise<ShipTicketResult> {
  const { linear, git, pr, progress } = deps;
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
  const check = checkConditions(ticket, me);
  // Public log: fixed text only, nothing from the ticket.
  const skip = (why: string) => { deps.log(`skipped: ${why}`); return "skipped" as const; };
  if (!check.ok) return skip("the ticket does not meet the start conditions");
  if (!sameRepo(check.repo, deps.repo)) return skip("the repo label names another repository");
  if (await linear.leftStartedAfter(issueId, requestedAt)) return skip("this request is older than the last run's end");
  if (stoppedSince(session)) {
    try {
      await removeDelegate();
      await linear.postActivity(sessionId, closing({ kind: "stopped" }, { note: "", prUrl: "", runUrl: deps.runUrl }));
    } catch (err) {
      deps.log("reporting", err);
      return "failed"; // nothing was reported, so cleanup tries.
    }
    return "stopped";
  }

  const deadline = deps.now() + STEP_BUDGET_MS;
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
  const watch = createWatch({ progress, isStopped, now: deps.now, every: deps.every, log: deps.log });
  const kit: Kit = { me, messages: session.messages, log: deps.log, watch: watch.watch };
  // Each station is one collapsible section of the Actions log.
  const section = async <T>(name: string, station: () => Promise<T>): Promise<T> => {
    deps.log(`::group::${name}`);
    try { return await station(); } finally { deps.log("::endgroup::"); }
  };

  let triageEnd: Outcome | undefined;
  let built: Built | undefined;
  let error = false;
  let toImplement = ticket;
  try {
    await bestEffort("adding the reaction", linear.addEyes(issueId));
    if (inProgress) await linear.setState(issueId, inProgress.id);
    await bestEffort("adding the run link", linear.addLink(sessionId, LINK.run, deps.runUrl));
    await progress.summary(ticket.title);
    // A ready ticket skips triage.
    await progress.plan([
      { content: TICKET_PLAN.triage, status: ready ? "canceled" : "inProgress" },
      { content: TICKET_PLAN.implement, status: ready ? "inProgress" : "pending" },
      { content: TICKET_PLAN.push, status: "pending" },
      { content: TICKET_PLAN.pr, status: "pending" },
    ]);
    await progress.thought(started({ triageFirst: !ready }));
    if (!ready) {
      const t = await section("Triage", () => triage(ticket, kit, deps));
      await progress.step(TICKET_PLAN.triage, "completed");
      if ("kind" in t) triageEnd = t;
      else {
        toImplement = t;
        await progress.step(TICKET_PLAN.implement, "inProgress");
        // A response ends the turn, so a reply typed during triage reaches implement.
        await progress.milestone(TRIAGED_IMPLEMENTING);
        // A stop that arrived while the brief was written must skip the implement sandbox.
        try { if (await isStopped()) stopped = true; } catch (err) { error = true; deps.log("checking Linear", err); }
      }
    }
    stopped ||= watch.wasStopped();
    if (!triageEnd && !stopped && !error)
      built = await section("Implement and review", () => buildAndReview(toImplement, kit, deps, isStopped, { deadline, now: deps.now }));
  } catch (err) {
    error = true;
    deps.log("the run", err);
  }
  stopped ||= watch.wasStopped();
  const work = built?.work;
  if (work) {
    error ||= work.error;
    stopped ||= work.stopped;
  }
  const choice = work?.choice;
  const newCommits = work?.newCommits ?? 0;

  // A stop the watch saw while triage finished still wins.
  let outcome: Outcome = triageEnd && !stopped ? triageEnd : decideOutcome({ stopped, error, result: work?.result, commits: work?.toDeliver ?? 0 });
  if (outcome.kind === "done") {
    await progress.step(TICKET_PLAN.implement, "completed");
    await progress.milestone(IMPLEMENTED);
  }
  let note = "";
  let ciNote = "";
  let token: string | undefined;
  let text: PrText | null = null;
  if (outcome.kind === "done") {
    const { summary } = outcome;
    const branch = choice!.branch;
    const base = built!.base;
    // The checklist's PR step covers writing the PR as well as opening it.
    await progress.step(TICKET_PLAN.pr, "inProgress");
    // Without a review base there is no range to describe, so the body falls back to code-built text.
    text = await section("Pull request", async () => {
      if (base === null) return null;
      let head: string, prompt: string;
      // buildPrPrompt refuses a range that is not two SHAs (SafeError), since the writer types it into a shell.
      try {
        head = await git.head(branch);
        prompt = buildPrPrompt({ range: { base, head }, work: [{
          ...toImplement, brief: latestBrief(toImplement.comments, me)?.body ?? null, summary,
        }] });
      } catch (err) { deps.log("the PR writer", err); return null; }
      return writePr(kit, deps, { branch, head, prompt, limitMs: Math.min(PR_TIMEOUT_MS, deadline - deps.now()) });
    });
    // A stop between stations, as the loop checks after each: one during the writer ends the run before the PR opens.
    stopped ||= watch.wasStopped();
    if (!stopped) try { stopped = await isStopped(); } catch (err) { error = true; deps.log("checking Linear", err); }
    if (stopped || error) outcome = decideOutcome({ stopped, error, result: work?.result, commits: work?.toDeliver ?? 0 });
  }
  if (outcome.kind === "done" && deps.appToken) {
    try { token = await deps.appToken(); } catch (err) {
      deps.log("making the App token", err);
      ciNote = CI_NOTE;
    }
  }
  if (outcome.kind === "done") await progress.step(TICKET_PLAN.push, newCommits > 0 ? "inProgress" : "canceled");
  if (newCommits > 0) {
    try {
      deps.log("pushing");
      await git.push(choice!.branch, token);
      if (outcome.kind === "done") await progress.step(TICKET_PLAN.push, "completed");
      if (outcome.kind === "failed") note = SAFE.partialPushed(choice!.branch);
    } catch (err) {
      deps.log("pushing", err);
      if (outcome.kind === "done") outcome = { kind: "failed", reason: FAILED.pushFailed };
      else note = FAILED.partialPushFailed;
      note = [note, await workflowNote(git, choice!.branch, deps.log)].filter(Boolean).join("\n\n");
    }
  } else if (outcome.kind === "failed" && outcome.reason !== FAILED.noCommits) {
    // The push above is this run's only write to GitHub. "No commits" already says there is nothing to deliver.
    note = SAFE.nothingPushed;
  }
  let prUrl = "";
  if (outcome.kind === "done") {
    const { title, body } = ticketPrBody({ text, ticket, summary: outcome.summary, checks: built!.checks, review: built!.review });
    try {
      deps.log("opening the pull request");
      prUrl = choice!.openPr === null
        ? await pr.create({ branch: choice!.branch, title, body }, token)
        : await pr.update(choice!.openPr, { title, body }, token);
      await progress.link(LINK.pr, prUrl);
      await progress.step(TICKET_PLAN.pr, "completed");
    } catch (err) {
      deps.log("opening the pull request", err);
      outcome = { kind: "failed", reason: FAILED.prFailed };
      if (choice!.openPr === null && !token) outcome.reason += ` ${PR_SETTING}`;
    }
    if (outcome.kind === "done") outcome = { ...outcome, summary: withReview(outcome.summary, built!.review) };
  }

  // A skipped step, and every step left after an early end, reads as canceled.
  await progress.end();
  try {
    const graduate = ticket.state.type === "triage" ? (triaged?.id ?? state.todoStateId) : state.todoStateId;
    const to = outcome.kind === "done" ? inReview?.id
      : outcome.kind === "propose" || outcome.kind === "human" || outcome.kind === "wontfix" ? graduate
      : state.todoStateId;
    if (to) await leaveInProgress(linear, state, to);
    if (outcome.kind === "stopped" || outcome.kind === "human" || outcome.kind === "wontfix") await removeDelegate();
    await linear.postActivity(sessionId, closing(outcome, { note, prUrl, runUrl: deps.runUrl, ciNote }));
    deps.state.write({ ...state, reported: true });
  } catch (err) {
    deps.log("reporting", err);
    return "failed"; // reported is still false, so cleanup tries again.
  }
  return outcome.kind;
}
