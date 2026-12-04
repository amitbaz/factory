import { z } from "zod";
import type { AgentInput, Kit } from "../foreman.ts";
import type { PrText } from "../pr-body.ts";

export const PR_MODEL = "claude-sonnet-5-5";
export const PR_TIMEOUT_MS = 15 * 60_000;

export const prTextSchema = z.object({
  title: z.string().min(1).max(120), why: z.string().min(1), summary: z.string(), decisions: z.string(), mergeDanger: z.string().min(1),
});
const _: PrText = {} as z.infer<typeof prTextSchema>; // the schema and PrText stay one shape
void _;

// The PR station: an agent writes the parts of the PR that need judgement. null when it fails or there is no time.
export async function writePr(
  kit: Pick<Kit, "log" | "watch">,
  deps: { runPr(a: AgentInput): Promise<PrText> },
  o: { branch: string; prompt: string; limitMs: number },
): Promise<PrText | null> {
  if (o.limitMs <= 0) return null;
  try {
    kit.log("running the PR writer");
    return prTextSchema.parse(await kit.watch(o.branch, o.prompt, o.limitMs, deps.runPr));
  } catch (err) { kit.log("the PR writer", err); return null; }
}
