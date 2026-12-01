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
