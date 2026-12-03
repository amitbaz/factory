import type { Child } from "../../linear.ts";

export const MAX_WAVE = 5;

export type Graph = { wave: Child[]; setAside: Set<string>; busy: Child[]; waiting: Child[]; done: boolean };

/**
 * Chooses the next wave of a spec's children. Everything is returned in `sortOrder`.
 * - finished: state type `completed` or `canceled`.
 * - satisfied blocker: inside the spec, merged or finished; outside the spec, finished.
 * - `setAside` in the result: the input set plus every child that depends on one of them,
 *   directly or not (through `blockers` inside the spec).
 * - busy: unfinished, not merged, state type `started`, and not in `ours`.
 * - candidates: unfinished, not merged, not set aside, not busy.
 *   `wave`: candidates whose blockers are all satisfied, first `max`. `waiting`: the other candidates.
 * - `done`: every child is merged or finished.
 */
export function planWave(
  children: Child[],
  i: { merged: Set<string>; setAside: Set<string>; ours: Set<string> },
  max = MAX_WAVE,
): Graph {
  const finished = (type: string) => type === "completed" || type === "canceled";
  const sorted = [...children].sort((a, b) => a.sortOrder - b.sortOrder);
  const inSpec = new Set(sorted.map((c) => c.id));

  const setAside = new Set(i.setAside);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of sorted) {
      if (!setAside.has(c.id) && c.blockers.some((b) => setAside.has(b.id))) { setAside.add(c.id); grew = true; }
    }
  }

  const satisfied = (b: Child["blockers"][number]) =>
    finished(b.stateType) || (inSpec.has(b.id) && (i.merged.has(b.id) || finished(sorted.find((c) => c.id === b.id)!.state.type)));

  const open = sorted.filter((c) => !finished(c.state.type) && !i.merged.has(c.id));
  const busy = open.filter((c) => c.state.type === "started" && !i.ours.has(c.id));
  const candidates = open.filter((c) => !setAside.has(c.id) && !busy.includes(c));
  const ready = candidates.filter((c) => c.blockers.every(satisfied));
  const wave = ready.slice(0, max);
  return {
    wave, setAside, busy,
    waiting: candidates.filter((c) => !wave.includes(c)),
    done: open.length === 0,
  };
}
