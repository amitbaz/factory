import { z } from "zod";
import { FAILED } from "./voice.ts";

export const resultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done"), prTitle: z.string().min(1), prBody: z.string().min(1), summary: z.string().min(1) }),
  z.object({ status: z.literal("blocked"), question: z.string().min(1) }),
]);

// A check the implementer ran, as it reports it.
export const checkSchema = z.object({ command: z.string().min(1), result: z.string().min(1) });
export type Check = z.infer<typeof checkSchema>;

// Why triage says the work should not be done; each reads differently on the ticket.
export const WONTFIX_WHY = ["already-implemented", "rejected", "cannot-reproduce"] as const;
export type WontfixWhy = (typeof WONTFIX_WHY)[number];

export type Outcome =
  | { kind: "done"; prTitle: string; prBody: string; summary: string }
  | { kind: "blocked"; question: string }
  | { kind: "stopped" }
  | { kind: "failed"; reason: string }
  | { kind: "propose"; proposal: string }
  | { kind: "needs-info"; questions: string }
  | { kind: "human"; reason: string }
  | { kind: "wontfix"; why: WontfixWhy; explanation: string };

// `reason` is our own text; agent output never goes into it.
export function decideOutcome(i: {
  stopped: boolean; error: boolean; result?: z.infer<typeof resultSchema>; commits: number;
}): Outcome {
  if (i.stopped) return { kind: "stopped" };
  if (i.error) return { kind: "failed", reason: FAILED.runError };
  if (!i.result) return { kind: "failed", reason: FAILED.noResult };
  if (i.result.status === "blocked") return { kind: "blocked", question: i.result.question };
  if (i.commits === 0) return { kind: "failed", reason: FAILED.noCommits };
  const { prTitle, prBody, summary } = i.result;
  return { kind: "done", prTitle, prBody, summary };
}

export type Pr = { number: number; state: "OPEN" | "CLOSED" | "MERGED" };

// Candidates are base, base-2, base-3, ... A candidate whose PR is closed or
// merged is skipped even if its remote branch is gone.
export function chooseBranch(
  base: string,
  look: (branch: string) => { exists: boolean; pr: Pr | null },
): { branch: string; continueFrom: boolean; openPr: number | null } {
  for (let n = 1; ; n++) {
    const branch = n === 1 ? base : `${base}-${n}`;
    const { exists, pr } = look(branch);
    if (pr && pr.state !== "OPEN") continue;
    if (pr) return { branch, continueFrom: true, openPr: pr.number };
    return { branch, continueFrom: exists, openPr: null };
  }
}
