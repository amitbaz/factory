// Diagnostics go to the run's Linear session, which already holds the ticket text and is private to the
// workspace, never to the run log, which can be public. Agent output is redacted on the host before it leaves.
import { resultEvidence, TOOLS_USED } from "./voice.ts";

export const REPORT_EVERY_MS = 60_000;
const EVIDENCE_MAX = 3_000;
const PARAMETER_MAX = 500;
// Shorter values (an App ID) aren't secrets, and replacing them would garble the text.
const SECRET_MIN = 8;
const REDACTED = "[redacted]";

// Replaces each known secret value. Longest first, so one that contains another goes whole.
export function redactor(values: (string | undefined)[]): (text: string) => string {
  const known = values.map((v) => v?.trim() ?? "").filter((v) => v.length >= SECRET_MIN).sort((a, b) => b.length - a.length);
  return (text) => known.reduce((t, v) => t.replaceAll(v, REDACTED), text);
}

// A fence longer than any backtick run inside, so the text can't close it.
export const codeBlock = (text: string, lang = "") => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${lang}\n${text}\n${fence}`;
};

const head = (s: string, n: number) => s.length <= n ? s : `${s.slice(0, n)}…`;
const tail = (s: string, n: number) => s.length <= n ? s : `…${s.slice(-n)}`;
const ends = (s: string, n: number) => s.length <= n ? s : `${s.slice(0, n / 2)}\n…\n${s.slice(-n / 2)}`;

// Tool names in one line of Claude Code's stream-json output, a subagent's own calls included. Arguments are never read.
export function toolNames(line: string): string[] {
  if (!line.startsWith("{")) return [];
  let content: unknown;
  try {
    const obj = JSON.parse(line);
    if (obj?.type !== "assistant") return [];
    content = obj.message?.content;
  } catch { return []; }
  if (!Array.isArray(content)) return [];
  return content
    .filter((b) => b?.type === "tool_use" && typeof b.name === "string")
    .map((b) => b.name === "Agent" || b.name === "Task" ? "subagent" : b.name as string);
}

export type Diagnostics = {
  // One raw line of the agent's output, while it runs. Runs inside muted(), so it never logs.
  line(line: string): void;
  // A station's unusable result: what its tag held, or the end of its output.
  evidence(station: string, e: { matched: boolean; text: string }): Promise<void>;
  // Posts what's pending, waits for every post, and logs a failed one by step name. Never throws.
  settle(): Promise<void>;
};

// Posts are queued in order and never change a run's outcome.
export function createDiagnostics(o: {
  postAction(action: string, parameter: string): Promise<void>;
  postThought(body: string): Promise<void>;
  redact(text: string): string;
  now(): number;
  log(step: string, err?: unknown): void;
}): Diagnostics {
  let counts = new Map<string, number>();
  let lastReport = o.now();
  let queue = Promise.resolve();
  let failure: { err: unknown } | undefined;
  const post = (send: () => Promise<void>) => {
    queue = queue.then(send).catch((err) => { failure ??= { err }; });
  };
  // Batched, so a long run shows one line a minute, not one per call.
  const report = () => {
    lastReport = o.now();
    if (counts.size === 0) return;
    const parameter = [...counts].map(([name, n]) => n > 1 ? `${name} ×${n}` : name).join(", ");
    counts = new Map();
    post(() => o.postAction(TOOLS_USED, head(o.redact(parameter), PARAMETER_MAX)));
  };
  const settle = async () => {
    report();
    await queue;
    if (failure) { o.log("posting diagnostics", failure.err); failure = undefined; }
  };
  return {
    line(line) {
      for (const name of toolNames(line)) counts.set(name, (counts.get(name) ?? 0) + 1);
      if (o.now() - lastReport >= REPORT_EVERY_MS) report();
    },
    evidence(station, e) {
      report();
      // Redacted before it is cut, so a cut can't leave part of a secret.
      const text = e.matched ? ends(o.redact(e.text), EVIDENCE_MAX) : tail(o.redact(e.text), EVIDENCE_MAX);
      post(() => o.postThought(`${resultEvidence(station, e.matched)}\n\n${codeBlock(text)}`));
      return settle();
    },
    settle,
  };
}
