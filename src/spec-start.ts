// The start role: a delegated issue with open sub-issues is a spec. This job brings the spec
// branch up to date, picks the next wave of tickets and hands their ids to the build jobs.
import { z } from "zod";
import { checkConditions, forRepo, hasDesignLabel, sameRepo } from "./conditions.ts";
import { planWave } from "./graph.ts";
import { pickStates, type Child } from "./linear.ts";
import { chooseBranch } from "./outcome.ts";
import { buildMergePrompt, buildPlanPrompt } from "./prompt.ts";
import { runTicket, sessionStopped, type AgentInput, type Linear, type Payload, type RunDeps, type RunState, type SpecCarry } from "./run.ts";
import { finishSpec, type Finish } from "./spec-finish.ts";
import { latestOutcome, notesComment } from "./spec-text.ts";
import { isTriagedReady } from "./triage.ts";
import { createWatch } from "./watch.ts";

export const planSchema = z.object({
  notes: z.string().min(1), holdBack: z.array(z.object({ identifier: z.string(), reason: z.string() })),
});
export const mergeSchema = z.object({ unmergedReason: z.string() });
export const PLAN_BRANCH = "factory-plan";
export const PLAN_MODEL = "claude-sonnet-5-5";
export const PLAN_TIMEOUT_MS = 30 * 60_000;
export const MERGE_MODEL = "claude-opus-5-5";
export const MERGE_TIMEOUT_MS = 60 * 60_000;

// Ids only: these travel through job outputs, which the public log can show.
export type WaveEntry = { issueId: string; identifier: string; notesCommentId: string | null };
export type StartResult =
  | { mode: "ticket"; result: Awaited<ReturnType<typeof runTicket>> }
  | { mode: "wave"; wave: WaveEntry[]; spec: SpecCarry }
  | { mode: "ended"; result: "done" | "stuck" | "stopped" | "failed" | "skipped" };

export type SpecDeps = RunDeps & {
  runPlan(a: AgentInput): Promise<z.infer<typeof planSchema>>;
  runMerge(a: AgentInput): Promise<z.infer<typeof mergeSchema>>;
  defaultBranch: string;
};

const finished = (type: string) => type === "completed" || type === "canceled";

// A started ticket this spec built but has not merged is the spec's own, not busy elsewhere.
export async function oursOf(children: Child[], merged: Set<string>, me: string, linear: Pick<Linear, "getTicket">) {
  const ours = new Set<string>();
  for (const c of children) {
    if (c.state.type === "started" && !merged.has(c.id)
      && latestOutcome((await linear.getTicket(c.id)).comments, me)?.kind === "built") ours.add(c.id);
  }
  return ours;
}

export async function startRun(payload: Payload, deps: SpecDeps): Promise<StartResult> {
  const { linear, git } = deps;
  const { issueId, sessionId, requestedAt } = payload;
  const [me, spec, children, session] = await Promise.all([
    linear.appUserId(), linear.getTicket(issueId), linear.getChildren(issueId), linear.getSession(sessionId),
  ]);
  const open = children.some((c) => !finished(c.state.type));
  if (!payload.spec && !open) return { mode: "ticket", result: await runTicket(payload, deps) };

  const { inProgress } = pickStates(spec.teamStates);
  const carry: SpecCarry = payload.spec ?? { priorStateId: spec.state.id, setAside: [] };
  const state: RunState = {
    issueId, sessionId, todoStateId: carry.priorStateId, inProgressStateId: inProgress?.id ?? null, reported: false,
  };
  // Linear's name until the branch is chosen; only a finished PR reads it.
  let choice: ReturnType<typeof chooseBranch> = { branch: spec.branchName, continueFrom: false, openPr: null };
  const ended = async (f: Finish): Promise<StartResult> =>
    ({ mode: "ended", result: await finishSpec(f, { spec, specBranch: choice.branch, choice, carry, me, state, requestedAt }, deps) });
  // Public log: fixed text only, nothing from the spec.
  const skip = (why: string): StartResult => { deps.log(`skipped: ${why}`); return { mode: "ended", result: "skipped" }; };

  // A fresh request is checked first, so an issue it does not apply to keeps its delegate and hears nothing.
  // A continuation applies while the spec is In Progress and its repo label names this repo; from then on
  // it always ends with a message.
  if (!payload.spec) {
    const check = checkConditions({ ...spec, stateType: spec.state.type }, me);
    if (!check.ok) return skip(check.missing.join(" "));
    if (!sameRepo(check.repo, deps.repo)) return skip("the repo label names another repository");
    if (await linear.leftStartedAfter(issueId, requestedAt)) return skip("this request is older than the last run's end");
  } else if (!inProgress || spec.state.id !== inProgress.id) {
    return skip("the spec is not In Progress");
  } else if (!forRepo(spec.labels, deps.repo)) {
    return skip("the repo label names another repository");
  }

  // Where the spec should be; anywhere else means a person moved it.
  let expected = spec.state.id;
  const isStopped = async () => {
    const [t, s] = await Promise.all([linear.getTicket(issueId), linear.getSession(sessionId)]);
    return t.delegateId !== me || t.state.id !== expected || sessionStopped(s, requestedAt);
  };
  const watch = createWatch({ linear, sessionId, isStopped, now: deps.now, every: deps.every, log: deps.log, setup: deps.setup });
  const bestEffort = async (step: string, write: Promise<unknown>) => {
    try { await write; } catch (err) { deps.log(step, err); }
  };

  // Before anything can move the spec, so cleanup can restore it.
  deps.state.write(state);
  try {
    if (spec.delegateId !== me || sessionStopped(session, requestedAt)) return await ended({ kind: "stopped" });
    choice = chooseBranch(spec.branchName, git.lookBranch);
    // A ref update only: the spec branch as origin holds it.
    await git.prepareBranch(choice);
    const merged = new Set(await git.trailers(choice.branch));
    // Every ticket closed during the run: what merged is the spec's result.
    if (!open) {
      return await ended(children.some((c) => merged.has(c.id))
        ? { kind: "done" } : { kind: "failed", reason: "The spec has no open tickets left." });
    }
    // The default-branch sync merges no ticket, so the wave can be planned before it.
    const graph = planWave(children, { merged, setAside: new Set(carry.setAside), ours: await oursOf(children, merged, me, linear) });
    // Before the sync, so a finished spec gets no merge, push or agent.
    if (!payload.spec && graph.done && choice.openPr !== null) {
      await linear.postActivity(sessionId, {
        type: "response",
        body: `Every ticket of this spec is already merged. Its pull request: https://github.com/${deps.repo}/pull/${choice.openPr}`,
      });
      return { mode: "ended", result: "done" };
    }
    // A blocker finished outside the spec, or a ticket shipped alone, must be there before its dependents are built.
    if (choice.continueFrom) {
      const main = `refs/remotes/origin/${deps.defaultBranch}`;
      if (!(await git.merge(choice.branch, main, `Merge ${deps.defaultBranch} into ${choice.branch}`))) {
        try {
          deps.log("running the merger");
          await watch.watch(choice.branch,
            buildMergePrompt([{ branch: `origin/${deps.defaultBranch}` }], choice.branch), MERGE_TIMEOUT_MS, deps.runMerge);
        } catch (err) { deps.log("merging the default branch", err); }
        if (watch.wasStopped()) return await ended({ kind: "stopped" });
        if (!(await git.contains(choice.branch, main)))
          return await ended({ kind: "failed", reason: "The default branch could not be merged into the spec branch." });
      }
    }
    deps.log("pushing");
    await git.push(choice.branch);

    if (!payload.spec) {
      await bestEffort("adding the reaction", linear.addEyes(issueId));
      if (inProgress) {
        expected = inProgress.id;
        await linear.setState(issueId, inProgress.id);
      }
      await bestEffort("adding the run link", linear.addLink(sessionId, "Run", deps.runUrl));
      await bestEffort("posting the start", linear.postActivity(sessionId, { type: "thought", body: "Building the spec." }));
    }
    if (graph.done) return await ended({ kind: "done" });
    if (graph.wave.length === 0) return await ended({ kind: "stuck", graph });

    let wave = graph.wave;
    let notesCommentId: string | null = null;
    if (wave.length >= 2) {
      let notes: string | null = null;
      try {
        const tickets = await Promise.all(wave.map((c) => linear.getTicket(c.id)));
        // Thrown away, like triage's branch; cut from the spec branch as just pushed, so it holds the synced code.
        await git.prepareBranch({ branch: PLAN_BRANCH, continueFrom: false, openPr: null }, choice.branch);
        deps.log("running the planner");
        const plan = planSchema.parse(await watch.watch(PLAN_BRANCH,
          buildPlanPrompt(spec, tickets.map((ticket) => ({ ticket, triaged: isTriagedReady(ticket.comments, me) && !hasDesignLabel(ticket.labels) })), me),
          PLAN_TIMEOUT_MS, deps.runPlan));
        const held = new Set(plan.holdBack.map((h) => h.identifier));
        wave = wave.filter((c) => !held.has(c.identifier));
        if (wave.length === 0) wave = [graph.wave[0]];
        notes = plan.notes;
      } catch (err) { deps.log("planning", err); }
      if (watch.wasStopped()) return await ended({ kind: "stopped" });
      if (notes !== null) {
        try { notesCommentId = await linear.postComment(issueId, notesComment(notes)); } catch (err) { deps.log("posting the wave notes", err); }
      }
    }
    await bestEffort("posting the wave",
      linear.postActivity(sessionId, { type: "thought", body: `Building ${wave.map((c) => c.identifier).join(", ")}.` }));
    return { mode: "wave", wave: wave.map((c) => ({ issueId: c.id, identifier: c.identifier, notesCommentId })), spec: carry };
  } catch (err) {
    deps.log("the run", err);
    return ended({ kind: "failed", reason: "The run ended with an error." });
  }
}
