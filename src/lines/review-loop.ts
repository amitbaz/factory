import type { z } from "zod";
import type { AgentInput, GitDeps, Kit } from "../foreman.ts";
import type { Ticket } from "../linear.ts";
import type { Check, resultSchema } from "../outcome.ts";
import type { PromptExtra } from "../prompt.ts";
import { FIX_TIMEOUT_MS, countWork, fix, implement, type Work } from "../stations/implement.ts";
import { MAX_REVIEWS, REVIEW_TIMEOUT_MS, review, type Finding, type ReviewEnd, type ReviewResult } from "../stations/review.ts";

export const STEP_BUDGET_MS = 340 * 60_000;
export const PR_RESERVE_MS = 20 * 60_000; // kept back from the deadline for the PR station

type Result = z.infer<typeof resultSchema>;
type Done = Extract<Result, { status: "done" }>;

export type LoopDeps = {
  git: Pick<GitDeps, "lookBranch" | "exists" | "prepareBranch" | "merge" | "head" | "track" | "countCommits" | "mergeBase" | "resetBranch">;
  runImplement(a: AgentInput): Promise<Result>;
  runReview(a: AgentInput): Promise<ReviewResult>;
};

// `base` is the merge-base SHA the review and the PR range start from, or null when it was never found.
export type Built = { work: Work; review: ReviewEnd; checks: Check[]; base: string | null };

// Implement, then up to MAX_REVIEWS reviews with a fix round between each, while the deadline leaves room
// for the next station and the PR. Each re-review looks only at what the fix round added.
export async function buildAndReview(
  ticket: Ticket, kit: Kit, deps: LoopDeps, isStopped: () => Promise<boolean>,
  o: { base?: string; extra?: PromptExtra; deadline: number; now(): number },
): Promise<Built> {
  const { git } = deps;
  const work = await implement(ticket, kit, deps, isStopped, { base: o.base, extra: o.extra });
  if (work.error || work.stopped || work.result?.status !== "done" || work.toDeliver === 0 || !work.choice)
    return { work, review: { status: "not-run", rounds: 0, open: [], notes: [] }, checks: [], base: null };
  const branch = work.choice.branch;
  let latest: Done = work.result;
  const notes: Finding[] = [];
  let rounds = 0;
  let earlier: Finding[] = [];

  const finish = async (status: ReviewEnd["status"], open: Finding[], base: string | null, question?: string): Promise<Built> => {
    await countWork(git, work, o.base, kit.log);
    work.result = latest;
    const end: ReviewEnd = { status, rounds, open, notes };
    if (question !== undefined) end.question = question;
    return { work, review: end, checks: latest.checks, base };
  };
  // Without this answer a PR could be opened against the person's wish, so it counts as an error.
  const stopped = async () => {
    try { if (await isStopped()) work.stopped = true; } catch (err) { work.error = true; kit.log("checking Linear", err); }
    return work.stopped || work.error;
  };

  let base: string, head: string;
  try {
    base = await git.mergeBase(branch, o.base ?? null);
    head = await git.head(branch);
  } catch (err) {
    kit.log("finding the review base", err);
    return finish("not-run", [], null);
  }
  let from = base;
  for (let round = 1; ; round++) {
    const gaveUp = () => finish(round === 1 ? "not-run" : "open", earlier, base);
    if (o.now() + REVIEW_TIMEOUT_MS + PR_RESERVE_MS > o.deadline) return gaveUp();
    const found = await review(ticket, kit, deps, {
      branch, range: { base: from, head }, claims: { summary: latest.summary, checks: latest.checks }, earlier,
      extra: o.extra, limitMs: REVIEW_TIMEOUT_MS,
    });
    if (await stopped() || !found) return gaveUp();
    rounds = round;
    notes.push(...found.findings.filter((f) => !f.blocking));
    const blocking = found.findings.filter((f) => f.blocking);
    if (blocking.length === 0) return finish("approved", [], base);
    if (round === MAX_REVIEWS) return finish("open", blocking, base);
    if (o.now() + FIX_TIMEOUT_MS + REVIEW_TIMEOUT_MS + PR_RESERVE_MS > o.deadline) return finish("open", blocking, base);
    let fixed: Result | undefined;
    try {
      fixed = await fix(ticket, kit, deps, { branch, findings: blocking, extra: o.extra, limitMs: FIX_TIMEOUT_MS });
    } catch (err) { kit.log("the fix round", err); }
    // A stop aborts the agent, so a failed fix round may be a stop and is checked like any other.
    if (await stopped() || !fixed) return finish("open", blocking, base);
    if (fixed.status === "blocked") return finish("open", blocking, base, fixed.question);
    let next: string;
    try { next = await git.head(branch); } catch (err) { kit.log("the fix round", err); return finish("open", blocking, base); }
    if (next === head) return finish("open", blocking, base);
    latest = fixed;
    from = head;
    head = next;
    earlier = blocking;
  }
}
