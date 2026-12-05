// The merge role: merges a wave's built tickets into the spec branch, in their order under the spec,
// then starts the next wave or ends the spec. "Merged" is read from the spec branch's trailers only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { leaveInProgress, sessionStopped, type Payload, type RunState, type SpecCarry } from "../../foreman.ts";
import { pickStates, type Child } from "../../linear.ts";
import { chooseBranch, type Check } from "../../outcome.ts";
import { merge } from "../../stations/merge.ts";
import { FAILED, SAFE, SPEC_PLAN, mergedNext } from "../../voice.ts";
import { createWatch } from "../../watch.ts";
import { buildOutcomeSchema, type BuildOutcome } from "./build.ts";
import { specChecklist } from "./checklist.ts";
import { finishSpec, type Finish } from "./finish.ts";
import { planWave } from "./graph.ts";
import { oursOf, type ShipSpecDeps, type WaveEntry } from "./start.ts";
import { mergeMessage, outcomeComment } from "./text.ts";

// One file per builder. A builder that crashed left none, and an unreadable one counts the same:
// its ticket has no outcome.
export function readOutcomes(dir: string): BuildOutcome[] {
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { return []; }
  return files.flatMap((f) => {
    try { return [buildOutcomeSchema.parse(JSON.parse(readFileSync(join(dir, f), "utf8")))]; } catch { return []; }
  });
}

export async function mergeWave(
  payload: Payload, wave: WaveEntry[], carry: SpecCarry, outcomes: BuildOutcome[], deps: ShipSpecDeps, cancelled = false,
): Promise<"wave" | "done" | "stuck" | "stopped" | "failed"> {
  const { linear, git, progress } = deps;
  const { issueId, sessionId, requestedAt } = payload;
  const [me, spec, session, children] = await Promise.all([
    linear.appUserId(), linear.getTicket(issueId), linear.getSession(sessionId), linear.getChildren(issueId),
  ]);
  const { inProgress } = pickStates(spec.teamStates);
  const state: RunState = {
    issueId, sessionId, todoStateId: carry.priorStateId, inProgressStateId: inProgress?.id ?? null, reported: false,
  };
  let choice: ReturnType<typeof chooseBranch> = { branch: spec.branchName, continueFrom: false, openPr: null };
  let mergeChecks: Check[] = [];
  const specStopped = (s: typeof spec, ss: typeof session) =>
    s.delegateId !== me || s.state.id !== inProgress?.id || sessionStopped(ss, requestedAt);
  const isStopped = async () => {
    const [s, ss] = await Promise.all([linear.getTicket(issueId), linear.getSession(sessionId)]);
    return specStopped(s, ss);
  };
  const watch = createWatch({ progress, isStopped, now: deps.now, every: deps.every, log: deps.log });
  const ended = (f: Finish) => finishSpec(f, {
    spec, specBranch: choice.branch, choice, carry, me, state, requestedAt,
    watch: watch.watch, mergeChecks, stopped: async () => watch.wasStopped() || await isStopped(),
  }, deps);
  const bestEffort = async (step: string, write: Promise<unknown>) => {
    try { await write; } catch (err) { deps.log(step, err); }
  };

  const outcome = new Map(outcomes.map((o) => [o.issueId, o]));
  const inWave = new Set(wave.map((e) => e.issueId));
  const tickets = children.filter((c) => inWave.has(c.id)).sort((a, b) => a.sortOrder - b.sortOrder);
  const built = tickets.filter((c) => outcome.get(c.id)?.kind === "built");
  // Only if still In Progress, so a person's move stands.
  const restore = async (c: Child) => {
    try {
      await leaveInProgress(linear, { issueId: c.id, inProgressStateId: pickStates(c.teamStates).inProgress?.id ?? null },
        outcome.get(c.id)!.priorStateId);
    } catch (err) { deps.log("restoring a ticket", err); }
  };
  const stop = async () => {
    for (const c of built) await restore(c);
    return ended({ kind: "stopped" });
  };

  // Until the push, nothing of this wave is on origin: a failure leaves every built ticket unmerged.
  let pushed = false;
  let done: Child[] = [];
  const failed = async (reason: string) => {
    if (!pushed) for (const c of built) await restore(c);
    return ended({ kind: "failed", reason, note: pushed && done.length ? SAFE.waveOnSpec(done) : SAFE.waveNotOnSpec });
  };

  // Before anything can move the spec, so cleanup can restore it.
  deps.state.write(state);
  // The builders never write the checklist; their outcome files say how the build went.
  const n = carry.wave ?? 1;
  await progress.plan(specChecklist(n, {
    plan: wave.some((e) => e.notesCommentId !== null) ? "completed" : "canceled",
    build: built.length > 0 ? "completed" : "canceled",
    merge: "inProgress",
  }, "pending"));
  try {
    // Cancelled in GitHub: this job still runs, but only to restore, like a cancelled single ticket.
    if (cancelled) return await failed(FAILED.cancelled);
    if (specStopped(spec, session)) return await stop();

    // A builder that set its ticket aside, or was stopped by a person moving it, already restored it.
    const setAside = new Set(carry.setAside);
    for (const c of tickets) {
      if (outcome.get(c.id)?.kind === "built") continue;
      setAside.add(c.id);
      if (!outcome.has(c.id)) {
        await bestEffort("posting the outcome",
          linear.postComment(c.id, outcomeComment("failed", FAILED.builderNoResult)));
      }
    }

    choice = chooseBranch(spec.branchName, git.lookBranch);
    await git.track(choice.branch);
    for (const c of built) await git.track(c.branchName);
    let unmergedReason = FAILED.notMerged;
    if (built.length === 1) await git.merge(choice.branch, built[0].branchName, mergeMessage(built[0]));
    if (built.length >= 2) {
      try {
        const items = built.map((c) => ({ branch: c.branchName, identifier: c.identifier, id: c.id }));
        const r = await merge(items, choice.branch, { log: deps.log, watch: watch.watch }, deps);
        if (r.unmergedReason) unmergedReason = r.unmergedReason;
        mergeChecks = r.checks;
      } catch (err) { deps.log("merging the wave", err); } // What it merged before the error still counts.
      if (watch.wasStopped()) return await stop();
    }

    const merged = new Set(await git.trailers(choice.branch));
    done = built.filter((c) => merged.has(c.id));
    for (const c of built.filter((c) => !merged.has(c.id))) {
      setAside.add(c.id);
      await restore(c);
      await bestEffort("posting the outcome", linear.postComment(c.id, outcomeComment("not merged", unmergedReason)));
    }

    try {
      deps.log("pushing");
      await git.push(choice.branch);
      pushed = true;
    } catch (err) {
      deps.log("pushing", err);
      return await failed(FAILED.mergedPushFailed);
    }
    for (const c of done) await bestEffort("deleting a ticket branch", git.deleteRemote(c.branchName));
    await progress.step(SPEC_PLAN.merge(n), "completed");

    const graph = planWave(children, { merged, setAside, ours: await oursOf(children, merged, me, linear) });
    if (graph.done) return await ended({ kind: "done" });
    if (graph.wave.length === 0) return await ended({ kind: "stuck", graph });

    // A response ends the turn, so a reply typed during the merge is delivered before the next wave.
    await progress.milestone(mergedNext(done, graph.wave));
    // Ids only, and the original request time: later stops and moves are compared with it.
    await git.dispatch({
      issueId, issueIdentifier: payload.issueIdentifier, sessionId, requestedAt,
      spec: { priorStateId: carry.priorStateId, setAside: [...setAside], wave: n + 1 },
    });
    // The next wave expects the spec In Progress; cleanup must not restore it.
    deps.state.write({ ...state, reported: true });
    return "wave";
  } catch (err) {
    deps.log("the run", err);
    return failed(FAILED.runError);
  }
}
