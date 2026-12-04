import { z } from "zod";
import type { AgentInput, GitDeps, Kit } from "../foreman.ts";
import type { PrText } from "../pr-body.ts";

export const PR_MODEL = "claude-sonnet-5-5";
export const PR_TIMEOUT_MS = 15 * 60_000;

export const prTextSchema = z.object({
  title: z.string().min(1).max(120), why: z.string().min(1), summary: z.string(), decisions: z.string(), mergeDanger: z.string().min(1),
});
const _: PrText = {} as z.infer<typeof prTextSchema>; // the schema and PrText stay one shape
void _;

// The PR station: an agent writes the parts of the PR that need judgement. null when it fails or there is no time.
// It reads ticket text and may not change anything: a moved branch is put back to `head` and the text does not count,
// so the host never pushes commits nobody reviewed.
export async function writePr(
  kit: Pick<Kit, "log" | "watch">,
  deps: { git: Pick<GitDeps, "head" | "resetBranch">; runPr(a: AgentInput): Promise<PrText> },
  o: { branch: string; head: string; prompt: string; limitMs: number },
): Promise<PrText | null> {
  if (o.limitMs <= 0) return null;
  let text: PrText | null = null;
  try {
    kit.log("running the PR writer");
    text = prTextSchema.parse(await kit.watch(o.branch, o.prompt, o.limitMs, deps.runPr));
  } catch (err) { kit.log("the PR writer", err); }
  try {
    if (await deps.git.head(o.branch) !== o.head) {
      kit.log("the PR writer moved the branch");
      await deps.git.resetBranch(o.branch, o.head);
      return null;
    }
  } catch (err) { kit.log("the PR writer", err); return null; }
  return text;
}
