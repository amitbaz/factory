import type { AgentInput, Kit } from "./foreman.ts";
import type { Progress } from "./progress.ts";

const MINUTE = 60_000;
const WATCH_MS = MINUTE;

// An agent watch: enforces the time limit, stops the agent when the person stops the run,
// and has the session checked in on once it has been quiet for a while.
export function createWatch(o: {
  progress: Pick<Progress, "checkIn" | "quiet" | "report">; isStopped: () => Promise<boolean>;
  now: () => number; every: (ms: number, fn: () => void) => () => void; log: Kit["log"];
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
      o.progress.checkIn(Math.floor((o.now() - startedAt) / MINUTE));
    });
    try {
      const result = await agent({ branch, prompt, signal: abort.signal });
      abort.signal.throwIfAborted();
      return result;
    } finally {
      stopWatch();
      o.progress.quiet();
      o.progress.report();
    }
  }
  return { watch, wasStopped: () => stopped };
}
