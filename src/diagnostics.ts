// Diagnostics go to the run's Linear session, which already holds the ticket text and is private to the
// workspace, never to the run log, which can be public. Agent output is redacted on the host before it leaves.
import { resultEvidence } from "./voice.ts";

const EVIDENCE_MAX = 3_000;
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

const tail = (s: string, n: number) => s.length <= n ? s : `…${s.slice(-n)}`;
const ends = (s: string, n: number) => s.length <= n ? s : `${s.slice(0, n / 2)}\n…\n${s.slice(-n / 2)}`;

// What the agent is doing while it runs goes to the session through src/progress.ts.
export type Diagnostics = {
  // A station's unusable result: what its tag held, or the end of its output.
  evidence(station: string, e: { matched: boolean; text: string }): Promise<void>;
  // Waits for every post and logs a failed one by step name. Never throws.
  settle(): Promise<void>;
};

// Posts are queued in order and never change a run's outcome.
export function createDiagnostics(o: {
  postThought(body: string): Promise<void>;
  redact(text: string): string;
  log(step: string, err?: unknown): void;
}): Diagnostics {
  let queue = Promise.resolve();
  let failure: { err: unknown } | undefined;
  const post = (send: () => Promise<void>) => {
    queue = queue.then(send).catch((err) => { failure ??= { err }; });
  };
  const settle = async () => {
    await queue;
    if (failure) { o.log("posting diagnostics", failure.err); failure = undefined; }
  };
  return {
    evidence(station, e) {
      // Redacted before it is cut, so a cut can't leave part of a secret.
      const text = e.matched ? ends(o.redact(e.text), EVIDENCE_MAX) : tail(o.redact(e.text), EVIDENCE_MAX);
      post(() => o.postThought(`${resultEvidence(station, e.matched)}\n\n${codeBlock(text)}`));
      return settle();
    },
    settle,
  };
}
