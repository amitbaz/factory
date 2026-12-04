import type { z } from "zod";

// Named as sandcastle's own, so describeError() still logs which of the three fixed messages ended a station.
// It carries no cause and no matched text: both hold agent output.
export class StructuredOutputError extends Error {
  override name = "StructuredOutputError";
}

// What each <tag> before the last </tag> encloses, nearest first; an unclosed tag after it is ignored.
// The output is every assistant message of the run, subagents' too, run together, so a tag named in earlier
// prose, or inside the JSON's own strings, must not decide where the result starts.
function enclosed(text: string, tag: string): string[] {
  const open = `<${tag}>`, end = text.lastIndexOf(`</${tag}>`);
  const found: string[] = [];
  for (let at = end - open.length; end !== -1 && at >= 0; at--) {
    at = text.lastIndexOf(open, at);
    if (at === -1) break;
    found.push(text.slice(at + open.length, end));
  }
  return found;
}

const unfence = (s: string) => /^```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(s)?.[1]?.trim() ?? s;

// A station's typed result from the agent's stdout, read the way sandcastle's run() reads its output:
// `Sandbox.run()`, which a shared sandbox uses, returns stdout only. The nearest tag that holds a valid result wins.
export function extractResult<T>(stdout: string, tag: string, schema: z.ZodType<T>): T {
  const found = enclosed(stdout, tag);
  if (found.length === 0) throw new StructuredOutputError(`Structured output tag <${tag}> not found in agent output`);
  let parsedAny = false;
  for (const raw of found) {
    let parsed: unknown;
    try { parsed = JSON.parse(unfence(raw.trim())); } catch { continue; }
    parsedAny = true;
    const r = schema.safeParse(parsed);
    if (r.success) return r.data;
  }
  throw new StructuredOutputError(parsedAny
    ? `Structured output tag <${tag}> failed schema validation`
    : `Structured output tag <${tag}> contains invalid JSON`);
}

// What a person needs when extractResult throws: the text the nearest tag enclosed, or, with no tag, the output.
// Agent output: it goes to the Linear session only, redacted, never into an error or the log.
export function resultEvidence(stdout: string, tag: string): { matched: boolean; text: string } {
  const nearest = enclosed(stdout, tag)[0];
  return nearest === undefined ? { matched: false, text: stdout } : { matched: true, text: nearest };
}
