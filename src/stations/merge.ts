import { z } from "zod";
import type { AgentInput, Kit } from "../foreman.ts";
import { checkSchema } from "../outcome.ts";
import { buildMergePrompt, type MergeItem } from "../prompt.ts";

export const MERGE_MODEL = "claude-opus-5-5";
export const MERGE_TIMEOUT_MS = 60 * 60_000;

export const mergeSchema = z.object({ unmergedReason: z.string(), checks: z.array(checkSchema).default([]) });
export type MergeResult = z.infer<typeof mergeSchema>;

export async function merge(
  items: MergeItem[],
  into: string,
  kit: Pick<Kit, "log" | "watch">,
  deps: { runMerge(a: AgentInput): Promise<MergeResult> },
): Promise<MergeResult> {
  kit.log("running the merger");
  const out = await kit.watch(into, buildMergePrompt(items, into), MERGE_TIMEOUT_MS, deps.runMerge);
  return mergeSchema.parse(out);
}
