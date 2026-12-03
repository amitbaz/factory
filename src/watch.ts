import type { AgentInput, Kit, Linear } from "./foreman.ts";
import { stillWorking } from "./voice.ts";

const MINUTE = 60_000;
const WATCH_MS = MINUTE;
const PROGRESS_MS = 9 * MINUTE; // Linear needs one at least every 10.

// An agent watch: enforces the time limit, stops the agent when the person stops the run,
// and keeps the session alive with progress thoughts.
export function createWatch(o: {
  linear: Pick<Linear, "postActivity">; sessionId: string; isStopped: () => Promise<boolean>;
  now: () => number; every: (ms: number, fn: () => void) => () => void; log: Kit["log"]; setup: string; progressPrefix?: string;
}): { watch: Kit["watch"]; wasStopped(): boolean } {
  let stopped = false;
  async function watch<T>(
    branch: string, prompt: string, limitMs: number, agent: (a: AgentInput) => Promise<T>,
  ): Promise<T> {
    const abort = new AbortController();
    const startedAt = o.now();
    const stopWatch = o.every(WATCH_MS, () => {
      if (o.now() - startedAt >= limitMs) abort.abort();
      o.isStopped().then((stop) => { if (stop) { stopped = true; abort.abort(); } }, (err) => o.log("checking Linear", err));
    });
    const stopProgress = o.every(PROGRESS_MS, () => {
      const minutes = Math.floor((o.now() - startedAt) / MINUTE);
      o.linear.postActivity(o.sessionId,
        { type: "thought", body: `${o.progressPrefix ?? ""}${stillWorking(minutes)}`, ephemeral: true },
      ).catch((err) => o.log("posting progress", err));
    });
    try {
      const result = await agent({ branch, prompt, setup: o.setup, signal: abort.signal });
      abort.signal.throwIfAborted();
      return result;
    } finally {
      stopWatch();
      stopProgress();
    }
  }
  return { watch, wasStopped: () => stopped };
}
