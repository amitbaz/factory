import type { z } from "zod";
import type { Ticket } from "./linear.ts";
import { chooseBranch, type resultSchema } from "./outcome.ts";
import { buildPrompt } from "./prompt.ts";
import type { Kit, RunDeps } from "./run.ts";

export const IMPLEMENT_MODEL = "claude-opus-5-5";
export const IMPLEMENT_TIMEOUT_MS = 120 * 60_000;

export type Work = {
  choice?: ReturnType<typeof chooseBranch>;
  result?: z.infer<typeof resultSchema>;
  newCommits: number; // added by this run
  toDeliver: number; // what a PR would carry
  error: boolean;
  stopped: boolean;
};

// The implement station: picks the ticket's branch, runs the agent on it and counts what it added.
// Pushing and the PR belong to the run, since later stations may work on the same branch first.
export async function implement(
  ticket: Ticket, kit: Kit, deps: Pick<RunDeps, "git" | "runImplement">, isStopped: () => Promise<boolean>,
): Promise<Work> {
  const work: Work = { newCommits: 0, toDeliver: 0, error: false, stopped: false };
  let start: string | undefined;
  try {
    work.choice = chooseBranch(ticket.branchName, deps.git.lookBranch);
    start = await deps.git.prepareBranch(work.choice);
    kit.log("running the agent");
    work.result = await kit.watch(work.choice.branch,
      buildPrompt("implement", ticket, kit.messages, kit.me), IMPLEMENT_TIMEOUT_MS, deps.runImplement);
  } catch (err) {
    work.error = true;
    kit.log("the run", err);
  }
  if (start === undefined || !work.choice) return work;
  // Without this answer a PR could be opened against the person's wish, so it counts as an error.
  try { if (await isStopped()) work.stopped = true; } catch (err) { work.error = true; kit.log("checking Linear", err); }
  try {
    work.toDeliver = work.newCommits = await deps.git.countCommits(start, work.choice.branch);
    // Work an earlier run pushed without a PR is still to be delivered.
    if (work.choice.continueFrom && work.choice.openPr === null)
      work.toDeliver = await deps.git.countCommits(null, work.choice.branch);
  } catch (err) { work.error = true; kit.log("counting commits", err); }
  return work;
}
