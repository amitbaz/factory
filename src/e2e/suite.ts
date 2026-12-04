// The harness: checks what it can before touching the target, holds the target, runs the chosen
// scenarios in order, searches each run's log for the ticket's text, and always cleans up:
// each scenario's tickets and PRs, then the caller and the lock, also on SIGINT or SIGTERM.
import type { E2eGitHub, E2eLinear, LinearIds, WorkflowRun } from "./clients.ts";
import { ConfigError, isRef, type E2eConfig } from "./config.ts";
import { holdTarget, once } from "./hold.ts";
import { assertNoTicketText } from "./log-checks.ts";

export type ScenarioContext = {
  linear: E2eLinear;
  github: E2eGitHub;
  config: E2eConfig;
  ids: LinearIds;
  ref: string;
  log(line: string): void;
  // Runs after the scenario, newest first, whether it passed or not.
  trackCleanup(fn: () => Promise<void>): void;
  // What the harness searches the run's log for.
  ticketText(...texts: string[]): void;
  recordRun(run: WorkflowRun): void;
  recordPr(url: string): void;
  // The recorded run's log, downloaded once.
  runLog(): Promise<string>;
  waitFor<T>(what: string, check: () => Promise<T | undefined>, timeoutMs: number): Promise<T>;
};

export type Scenario = { name: string; run(ctx: ScenarioContext): Promise<void> };

export type ScenarioResult = { name: string; ok: boolean; error?: string; runUrl?: string; prUrl?: string };

export type SuiteDeps = {
  linear: E2eLinear;
  github: E2eGitHub;
  config: E2eConfig;
  scenarios: Scenario[];
  now(): number;
  sleep(ms: number): Promise<void>;
  print(line: string): void;
  // Registers a handler for SIGINT and SIGTERM; returns the unregister.
  onInterrupt(handler: (signal: string) => void): () => void;
  exit(code: number): void;
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function pickScenarios(table: Scenario[], names?: string[]): Scenario[] {
  if (!names || names.length === 0) return table;
  const unknown = names.filter((n) => !table.some((s) => s.name === n));
  if (unknown.length > 0)
    throw new ConfigError(`unknown scenario ${unknown.join(", ")}; known: ${table.map((s) => s.name).join(", ")}`);
  return names.map((n) => table.find((s) => s.name === n)!);
}

export async function runSuite(deps: SuiteDeps, opts: { ref: string; only?: string[] }): Promise<{ code: number; results: ScenarioResult[] }> {
  const { config, github, print } = deps;
  if (!isRef(opts.ref)) throw new ConfigError("--ref is not a valid branch or tag name");
  const chosen = pickScenarios(deps.scenarios, opts.only);
  // Labels and users first: a missing one fails before anything on the target changes.
  const ids = await deps.linear.resolve(config);

  const cleanups: (() => Promise<void>)[] = [];
  const drain = async (): Promise<string[]> => {
    const failed: string[] = [];
    for (let fn = cleanups.pop(); fn; fn = cleanups.pop()) {
      try { await fn(); } catch (err) { failed.push(message(err)); print(`cleanup failed: ${message(err)}`); }
    }
    return failed;
  };
  // The handlers go up before the caller is pinned, so an interrupt while holding still lets go.
  const holding = holdTarget({
    github, repo: config.targetRepo, callerPath: config.callerPath, ref: opts.ref, restoreRef: config.restoreRef,
    staleMs: config.lockStaleMs, now: deps.now, note: `suite run at ${new Date(deps.now()).toISOString()} for ${opts.ref}`,
    log: print,
  });
  const teardown = once(async () => {
    try { await drain(); } finally {
      const hold = await holding.catch(() => null); // a refused or failed hold changed nothing
      await hold?.release();
    }
  });
  const off = deps.onInterrupt((signal) => {
    print(`${signal}: cleaning up before exit`);
    teardown().catch((err) => print(`cleanup failed: ${message(err)}`))
      .finally(() => deps.exit(signal === "SIGTERM" ? 143 : 130));
  });
  try {
    await holding;
  } catch (err) {
    off();
    throw err;
  }

  const results: ScenarioResult[] = [];
  try {
    for (const scenario of chosen) {
      print(`running ${scenario.name}`);
      results.push(await runOne(scenario));
    }
  } finally {
    off();
    await teardown();
  }

  for (const r of results) {
    print(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : `: ${r.error}`}`);
    print(`  run: ${r.runUrl ?? "none"}`);
    print(`  pr:  ${r.prUrl ?? "none"}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  print(`${results.length - failed} passed, ${failed} failed`);
  return { code: failed > 0 ? 1 : 0, results };

  async function runOne(scenario: Scenario): Promise<ScenarioResult> {
    const result: ScenarioResult = { name: scenario.name, ok: true };
    const texts: string[] = [];
    let run: WorkflowRun | undefined;
    let log: Promise<string> | undefined;
    const ctx: ScenarioContext = {
      linear: deps.linear, github, config, ids, ref: opts.ref,
      log: (line) => print(`  ${scenario.name}: ${line}`),
      trackCleanup: (fn) => { cleanups.push(fn); },
      ticketText: (...t) => { texts.push(...t); },
      recordRun: (r) => { run = r; log = undefined; result.runUrl = r.url; },
      recordPr: (url) => { result.prUrl = url; },
      runLog: () => {
        if (!run) return Promise.reject(new Error("no run recorded"));
        const id = run.id;
        return (log ??= github.runLog(config.targetRepo, id));
      },
      async waitFor(what, check, timeoutMs) {
        const start = deps.now();
        for (;;) {
          const v = await check();
          if (v !== undefined) return v;
          if (deps.now() - start >= timeoutMs) throw new Error(`timed out after ${Math.round(timeoutMs / 60_000)} min waiting for ${what}`);
          await deps.sleep(config.pollMs);
        }
      },
    };

    const fail = (why: string) => {
      result.error = result.ok ? why : `${result.error}; ${why}`;
      result.ok = false;
    };
    try {
      await scenario.run(ctx);
    } catch (err) {
      fail(message(err));
    }
    // Every scenario's log is searched for its ticket's text, whatever else it checked.
    try {
      if (run && texts.length > 0) assertNoTicketText(await ctx.runLog(), texts);
      else if (result.ok) fail("the scenario recorded no run and ticket text, so its log was not searched");
    } catch (err) {
      fail(message(err));
    }
    const failedCleanups = await drain();
    if (failedCleanups.length > 0) fail(`cleanup failed: ${failedCleanups.join("; ")}`);
    return result;
  }
}
