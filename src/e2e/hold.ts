// Holding the target: one suite run at a time, with the target's caller pinned to the ref under test.
// repository_dispatch runs only the default branch's workflows and `uses:` takes no expression,
// so the ref is committed to the default branch and put back when the suite lets go.
import type { E2eGitHub } from "./clients.ts";

export const LOCK_BRANCH = "e2e-suite-lock";

export class TargetHeld extends Error {
  override name = "TargetHeld";
}

const USES = /(\/\.github\/workflows\/run\.yml@)([^\s'"#]+)/g;

// The caller with its reusable workflow pinned to `ref`. Exactly one `run.yml@` pin is expected.
export function pinCaller(content: string, ref: string): string {
  const pins = [...content.matchAll(USES)];
  if (pins.length !== 1) throw new Error(`the caller should have one run.yml@ pin, found ${pins.length}`);
  return content.replace(USES, `$1${ref}`);
}

export const pinOf = (content: string): string | null => [...content.matchAll(USES)][0]?.[2] ?? null;

export function restoreByHand(o: { repo: string; callerPath: string; restoreRef: string }): string {
  return [
    `To free it by hand: point the run.yml@ pin in ${o.callerPath} on ${o.repo}'s default branch back at ${o.restoreRef},`,
    `close any open pull requests and Linear tickets the suite made, then delete the ${LOCK_BRANCH} branch.`,
  ].join(" ");
}

export type Hold = { release(): Promise<void> };

export async function holdTarget(o: {
  github: E2eGitHub;
  repo: string; callerPath: string; ref: string; restoreRef: string;
  staleMs: number; now(): number; note: string;
  log(line: string): void;
}): Promise<Hold> {
  const { github, repo } = o;

  if (!(await github.createLock(repo, o.note))) {
    const held = await github.readLock(repo);
    const age = held ? o.now() - held.createdAt : 0;
    if (held && age > o.staleMs) {
      o.log(`taking over a stale lock on ${repo} (${Math.round(age / 60_000)} min old: ${held.note})`);
      await github.deleteLock(repo);
    }
    if (!held || age <= o.staleMs || !(await github.createLock(repo, o.note)))
      throw new TargetHeld(`another suite run holds ${repo}${held ? ` (${held.note})` : ""}. ${restoreByHand(o)}`);
  }

  let original: string | null = null;
  const release = once(async () => {
    try {
      if (original === null) return;
      // Only the pin moves back: anything else changed in the caller meanwhile stays.
      const current = await github.readFile(repo, o.callerPath);
      const restored = pinCaller(current && pinOf(current.content) !== null ? current.content : original, o.restoreRef);
      if (current && current.content !== restored) {
        await github.writeFile(repo, o.callerPath, restored, current.sha, `e2e: point the caller back at ${o.restoreRef}`);
        o.log(`caller on ${repo} points at ${o.restoreRef} again`);
      }
    } finally {
      await github.deleteLock(repo);
    }
  });

  try {
    const caller = await github.readFile(repo, o.callerPath);
    if (!caller) throw new Error(`${repo} has no ${o.callerPath}`);
    const pinned = pinCaller(caller.content, o.ref);
    original = caller.content;
    if (pinned !== caller.content) {
      await github.writeFile(repo, o.callerPath, pinned, caller.sha, `e2e: point the caller at ${o.ref}`);
      o.log(`caller on ${repo} points at ${o.ref}`);
    }
  } catch (err) {
    await release();
    throw err;
  }
  return { release };
}

// The first call's promise, for every later call too: a signal and the finally block may both release.
export function once(fn: () => Promise<void>): () => Promise<void> {
  let p: Promise<void> | undefined;
  return () => (p ??= fn());
}
