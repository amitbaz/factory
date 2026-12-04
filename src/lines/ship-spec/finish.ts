// How a spec run ends: the PR, one question for everything set aside, a stop or a failure.
import { leaveInProgress, type RunState, type SpecCarry } from "../../foreman.ts";
import { CI_NOTE, FAILED, LINK, PR_SETTING, SPEC_PLAN, STOPPED_SPEC, failure, specBuilt, specStuck, type Ref } from "../../voice.ts";
import { pickStates, type Ticket } from "../../linear.ts";
import type { chooseBranch } from "../../outcome.ts";
import type { Graph } from "./graph.ts";
import type { ShipSpecDeps } from "./start.ts";
import { LABELS, latestOutcome } from "./text.ts";

export type Finish =
  | { kind: "done" } | { kind: "stuck"; graph: Graph } | { kind: "stopped" }
  // `note`: what is safe, only where the caller's code path knows it.
  | { kind: "failed"; reason: string; note?: string };

// The first line of prose in a summary, as plain text: the PR shows one sentence per ticket, not its whole comment.
// A collapsible section (`+++ Title` … `+++`, or `>>>` once Linear normalizes it) is detail, never the lead.
export function leadSentence(summary: string): string {
  let folded = false;
  for (const line of summary.split("\n")) {
    const t = line.trim();
    if (/^(\+\+\+|>>>)/.test(t)) { folded = t.length > 3 || !folded; continue; }
    const text = t.replace(/^[#\-*>\s]+/, "").replace(/\*+$/, "").trim();
    if (!folded && text) return text;
  }
  return "";
}

export function prBody(spec: Ticket, built: { identifier: string; title: string; summary: string }[]): string {
  return [
    `Implements ${spec.identifier}: ${spec.title}.`,
    ...built.map((t) => `## ${t.identifier}: ${t.title}\n\n${leadSentence(t.summary)}`),
    `Closes ${[spec, ...built].map((t) => t.identifier).join(", ")}`,
  ].join("\n\n");
}

export async function finishSpec(
  f: Finish,
  ctx: {
    spec: Ticket; specBranch: string; choice: ReturnType<typeof chooseBranch>; carry: SpecCarry; me: string; state: RunState;
    requestedAt: string;
  },
  deps: ShipSpecDeps,
): Promise<"done" | "stuck" | "stopped" | "failed"> {
  const { linear, progress } = deps;
  const { spec, state, me } = ctx;
  try {
    if (f.kind === "done") {
      await progress.step(SPEC_PLAN.pr, "inProgress");
      const ended = await openPr(ctx, deps);
      if ("reason" in ended) f = { kind: "failed", reason: ended.reason };
      else {
        await progress.link(LINK.pr, ended.prUrl);
        await progress.step(SPEC_PLAN.pr, "completed");
        const { inReview } = pickStates(spec.teamStates);
        for (const t of ended.merged) {
          const to = pickStates(t.teamStates).inReview;
          if (to) await leaveInProgress(linear, { issueId: t.id, inProgressStateId: pickStates(t.teamStates).inProgress?.id ?? null }, to.id);
        }
        if (inReview) await leaveInProgress(linear, state, inReview.id);
        await linear.postActivity(state.sessionId, {
          type: "response", body: specBuilt(ended.merged, ended.prUrl, ended.ciNote),
        });
      }
    }
    // A skipped step, and every step left after an early end, reads as canceled.
    await progress.end();
    if (f.kind === "stuck") {
      const { graph } = f;
      const setAside: Parameters<typeof specStuck>[0]["setAside"] = [];
      const waiting: Ref[] = [...graph.waiting];
      for (const id of graph.setAside) {
        const t = await linear.getTicket(id);
        // Only this run's outcomes: a dependent can still carry a question from an earlier run.
        const since = Date.parse(ctx.requestedAt);
        const o = latestOutcome(t.comments.filter((c) => Date.parse(c.createdAt) >= since), me);
        // A dependent of a set-aside ticket has no question of its own: it waits.
        if (o && o.kind !== "built") setAside.push({ ticket: t, label: LABELS[o.kind], text: o.text });
        else waiting.push(t);
      }
      const busy = graph.busy.filter((c) => !graph.setAside.has(c.id));
      await leaveInProgress(linear, state, ctx.carry.priorStateId);
      await linear.postActivity(state.sessionId, { type: "elicitation", body: specStuck({ setAside, busy, waiting }) });
    }
    if (f.kind === "stopped") {
      await leaveInProgress(linear, state, ctx.carry.priorStateId);
      // Linear holds replies written during a run; without the delegate, one cannot restart it.
      if ((await linear.getTicket(spec.id)).delegateId === me) await linear.clearDelegate(spec.id);
      await linear.postActivity(state.sessionId, { type: "response", body: STOPPED_SPEC });
    }
    if (f.kind === "failed") {
      await leaveInProgress(linear, state, ctx.carry.priorStateId);
      await linear.postActivity(state.sessionId, { type: "error", body: failure(f.reason, deps.runUrl, f.note) });
    }
    deps.state.write({ ...state, reported: true });
  } catch (err) {
    deps.log("reporting", err);
    return "failed"; // reported is still false, so cleanup tries again.
  }
  return f.kind;
}

// The spec branch is already pushed; this opens or updates its PR.
async function openPr(
  ctx: Parameters<typeof finishSpec>[1], deps: ShipSpecDeps,
): Promise<{ reason: string } | { merged: Ticket[]; prUrl: string; ciNote: string }> {
  const { linear } = deps;
  const { spec, choice } = ctx;
  let token: string | undefined;
  let ciNote = "";
  if (deps.appToken) {
    try { token = await deps.appToken(); } catch (err) {
      deps.log("making the App token", err);
      ciNote = CI_NOTE;
    }
  }
  const mergedIds = new Set(await deps.git.trailers(ctx.specBranch));
  const children = (await linear.getChildren(spec.id)).filter((c) => mergedIds.has(c.id));
  const built = (t: Ticket) => { const o = latestOutcome(t.comments, ctx.me); return o?.kind === "built" ? o.text : null; };
  const merged = await Promise.all(children.map((c) => linear.getTicket(c.id)));
  const body = prBody(spec, merged.map((t) => ({
    identifier: t.identifier, title: t.title, summary: built(t) ?? "",
  })));
  try {
    deps.log("opening the pull request");
    const prUrl = choice.openPr === null
      ? await deps.pr.create({ branch: ctx.specBranch, title: spec.title, body }, token)
      : await deps.pr.update(choice.openPr, { title: spec.title, body }, token);
    return { merged, prUrl, ciNote };
  } catch (err) {
    deps.log("opening the pull request", err);
    let reason: string = FAILED.prFailed;
    if (choice.openPr === null && !token) reason += ` ${PR_SETTING}`;
    return { reason };
  }
}
