// Sandcastle prints the branch name, which contains the ticket's title.
export async function muted<T>(fn: () => Promise<T>): Promise<T> {
  const streams = [process.stdout, process.stderr];
  const saved = streams.map((s) => s.write);
  for (const s of streams)
    s.write = ((...args: unknown[]) => {
      const done = args.at(-1);
      if (typeof done === "function") process.nextTick(done as () => void);
      return true;
    }) as typeof s.write;
  try {
    return await fn();
  } finally {
    streams.forEach((s, i) => { s.write = saved[i]; });
  }
}

type Proc = Pick<NodeJS.EventEmitter, "prependListener" | "removeListener" | "listenerCount">;
type Stream = { write: (...args: never[]) => boolean };
const SHUTDOWN = ["exit", "SIGINT", "SIGTERM"] as const;

// While a sandbox is open, sandcastle prints its worktree path, which holds the branch name, if the process
// exits or is signalled (a cancelled job). Our handler goes first and silences output. A signal nothing
// else handles still ends the process, as it would without a handler. Returns the guard's removal.
export function quietOnShutdown(o: { proc?: Proc; streams?: Stream[]; exit?: (code: number) => void } = {}): () => void {
  const proc = o.proc ?? process;
  const streams = o.streams ?? [process.stdout, process.stderr];
  const exit = o.exit ?? ((code: number) => process.exit(code));
  const handlers = SHUTDOWN.map((event) => {
    const handler = () => {
      for (const s of streams) s.write = (() => true) as Stream["write"];
      if (event !== "exit" && proc.listenerCount(event) === 1) exit(1);
    };
    proc.prependListener(event, handler);
    return [event, handler] as const;
  });
  return () => { for (const [event, handler] of handlers) proc.removeListener(event, handler); };
}
