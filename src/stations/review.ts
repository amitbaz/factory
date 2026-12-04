import { z } from "zod";
import type { AgentInput, GitDeps, Kit } from "../foreman.ts";
import type { Ticket } from "../linear.ts";
import type { Check } from "../outcome.ts";
import { buildPrompt, type PromptExtra, type Range } from "../prompt.ts";

export const REVIEW_MODEL = "claude-opus-5-5";
export const REVIEW_TIMEOUT_MS = 30 * 60_000;
export const MAX_REVIEWS = 3;

export const findingSchema = z.object({
  blocking: z.boolean(), axis: z.enum(["brief", "standards"]), where: z.string(), text: z.string().min(1),
});
export type Finding = z.infer<typeof findingSchema>;
export const reviewSchema = z.object({ findings: z.array(findingSchema) });
export type ReviewResult = z.infer<typeof reviewSchema>;

// How a review loop ended. `rounds` counts the reviews that ran; `open` holds the blocking findings left.
// `outOfTime`: the deadline skipped a review or fix round. `unchecked`: a fix round that failed or asked left commits.
export type ReviewEnd = {
  status: "approved" | "open" | "not-run"; rounds: number; open: Finding[]; notes: Finding[]; question?: string;
  outOfTime?: true; unchecked?: true;
};

// The review station: a read-only agent looks at the diff over `range` on the ticket's branch.
// It may not change anything, so a moved branch is put back and the review counts as not run.
export async function review(
  ticket: Ticket, kit: Kit,
  deps: { git: Pick<GitDeps, "head" | "resetBranch">; runReview(a: AgentInput): Promise<ReviewResult> },
  o: {
    branch: string; range: Range; claims: { summary: string; checks: Check[] }; earlier: Finding[];
    extra?: PromptExtra; limitMs: number;
  },
): Promise<ReviewResult | null> {
  let result: ReviewResult | null = null;
  try {
    kit.log("running the reviewer");
    result = reviewSchema.parse(await kit.watch(o.branch,
      buildPrompt("review", ticket, kit.messages, kit.me, { ...o.extra, review: { range: o.range, claims: o.claims, earlier: o.earlier } }),
      o.limitMs, deps.runReview));
  } catch (err) { kit.log("the review", err); }
  try {
    if (await deps.git.head(o.branch) !== o.range.head) {
      kit.log("the reviewer moved the branch");
      await deps.git.resetBranch(o.branch, o.range.head);
      return null;
    }
  } catch (err) { kit.log("the review", err); return null; }
  return result;
}
