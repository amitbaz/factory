import type { z } from "zod";

// Named as sandcastle's own, so describeError() still logs which of the three fixed messages ended a station.
// It carries no cause and no matched text: both hold agent output.
export class StructuredOutputError extends Error {
  override name = "StructuredOutputError";
}

// The last complete <tag>...</tag>; an unclosed tag after it is ignored.
function lastTag(text: string, tag: string): string | undefined {
  const open = `<${tag}>`, close = `</${tag}>`;
  let found: string | undefined;
  for (let from = 0; ;) {
    const start = text.indexOf(open, from);
    if (start === -1) return found;
    const end = text.indexOf(close, start + open.length);
    if (end === -1) return found;
    found = text.slice(start + open.length, end);
    from = end + close.length;
  }
}

const unfence = (s: string) => /^```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(s)?.[1]?.trim() ?? s;

// A station's typed result from the agent's stdout, read the way sandcastle's run() reads its output:
// `Sandbox.run()`, which a shared sandbox uses, returns stdout only.
export function extractResult<T>(stdout: string, tag: string, schema: z.ZodType<T>): T {
  const raw = lastTag(stdout, tag);
  if (raw === undefined) throw new StructuredOutputError(`Structured output tag <${tag}> not found in agent output`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfence(raw.trim()));
  } catch {
    throw new StructuredOutputError(`Structured output tag <${tag}> contains invalid JSON`);
  }
  const r = schema.safeParse(parsed);
  if (!r.success) throw new StructuredOutputError(`Structured output tag <${tag}> failed schema validation`);
  return r.data;
}
