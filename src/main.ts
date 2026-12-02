import { secrets } from "./secrets.ts"; // first
import { execFileSync } from "node:child_process";
import { readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCode, Output, run } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { z } from "zod";
import { botIdentity, createGh, createGit, createPr } from "./git.ts";
import { createGitHubApp } from "./github-app.ts";
import { createLinear } from "./linear.ts";
import { muted } from "./mute.ts";
import { resultSchema } from "./outcome.ts";
import { setupCommand } from "./prompt.ts";
import { IMPLEMENT_MODEL, IMPLEMENT_TIMEOUT_MS } from "./implement.ts";
import { bindLinear, payloadSchema, runTicket } from "./run.ts";
import { describeError, SafeError } from "./safe-error.ts";
import { TRIAGE_MODEL, TRIAGE_TIMEOUT_MS, triageSchema } from "./triage.ts";

// Step names and error classes only: this log is public on public repositories.
const log = (step: string, err?: unknown) =>
  err === undefined ? console.log(step) : console.error(`${step} failed: ${describeError(err)}`);

function fail(err: unknown): never {
  log("factory", err);
  process.exit(1);
}
// Node would print the whole error.
process.on("uncaughtException", fail);

const text = z.string().min(1);

async function main() {
  const { linearClientId, linearClientSecret, claudeToken, ghToken, appId, appKey } = z.object({
    linearClientId: text, linearClientSecret: text, claudeToken: text, ghToken: text,
    // GitHub exports an unset secret as ""; a pasted App ID can carry spaces.
    appId: z.string().trim().optional(), appKey: z.string().optional(),
  }).parse(secrets);
  const env = z.object({
    PAYLOAD: text, TARGET_DIR: text, DEFAULT_BRANCH: text, FACTORY_NODE_BIN: text, RUNNER_TEMP: text,
    GITHUB_REPOSITORY: text, GITHUB_SERVER_URL: text, GITHUB_RUN_ID: text,
  }).parse(process.env);
  const payload = payloadSchema.parse(JSON.parse(env.PAYLOAD));

  const config = {
    targetDir: env.TARGET_DIR, tempDir: env.RUNNER_TEMP, repo: env.GITHUB_REPOSITORY,
    serverUrl: env.GITHUB_SERVER_URL, defaultBranch: env.DEFAULT_BRANCH, token: ghToken,
  };
  const gh = createGh(config);
  const statePath = join(env.RUNNER_TEMP, "run-state.json");

  // Opt-in: with both secrets the App opens the PR, so it can trigger the target's own workflows.
  const useApp = Boolean(appId && appKey);
  if (Boolean(appId) !== Boolean(appKey)) log("App secrets: only one of FACTORY_APP_ID and FACTORY_APP_PRIVATE_KEY is set");
  // Async, so a PKCS#1 key throws as a rejection the callers below already handle.
  const app = async () => createGitHubApp(appId!, appKey!);
  if (useApp) {
    try {
      const slug = await (await app()).appSlug();
      const id = Number(gh([`users/${slug}[bot]`, "--jq", ".id"]));
      if (!Number.isInteger(id) || id <= 0) throw new SafeError("GitHub App bot user id is not a positive integer");
      const { name, email } = botIdentity(slug, id);
      const opts = { stdio: "pipe", env: { PATH: process.env.PATH, HOME: process.env.HOME } } as const;
      execFileSync("git", ["config", "--global", "user.name", name], opts);
      execFileSync("git", ["config", "--global", "user.email", email], opts);
    } catch (err) {
      log("setting the App's git identity", err);
    }
  }

  // One sandboxed agent run; the stations differ only in branch, prompt, model, output schema and time limit.
  const runSandboxed = <T>(
    { branch, prompt, setup, signal }: { branch: string; prompt: string; setup: string; signal: AbortSignal },
    model: string, schema: z.ZodType<T>, timeoutMs: number,
  ): Promise<T> => muted(async () => (await run({
    cwd: env.TARGET_DIR,
    // Capture follows symlinks out of the sandbox and a retry copies the file back in, so a hostile agent could read host files.
    agent: claudeCode(model, { captureSessions: false }),
    sandbox: bwrap({ env: { CLAUDE_CODE_OAUTH_TOKEN: claudeToken } }),
    branchStrategy: { type: "branch", branch },
    prompt,
    hooks: { sandbox: { onSandboxReady: [{ command: setup, timeoutMs: 900_000 }] } },
    output: Output.object({ tag: "result", schema }),
    logging: { type: "file", path: join(env.RUNNER_TEMP, "agent.log") },
    idleTimeoutSeconds: timeoutMs / 1000,
    signal,
  })).output);

  return runTicket(payload, {
    linear: bindLinear(createLinear({ clientId: linearClientId, clientSecret: linearClientSecret })),
    git: createGit(config, gh),
    pr: createPr(config, gh),
    runImplement: (a) => runSandboxed(a, IMPLEMENT_MODEL, resultSchema, IMPLEMENT_TIMEOUT_MS),
    runTriage: (a) => runSandboxed(a, TRIAGE_MODEL, triageSchema, TRIAGE_TIMEOUT_MS),
    state: {
      // Renamed into place, so a cancelled job never leaves half a file for cleanup.
      write(s) {
        writeFileSync(`${statePath}.new`, JSON.stringify(s));
        renameSync(`${statePath}.new`, statePath);
      },
    },
    setup: setupCommand(readdirSync(env.TARGET_DIR), env.FACTORY_NODE_BIN),
    repo: env.GITHUB_REPOSITORY,
    runUrl: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
    now: Date.now,
    every(ms, fn) {
      const timer = setInterval(fn, ms);
      return () => clearInterval(timer);
    },
    log,
    appToken: useApp ? async () => {
      const t = await (await app()).installationToken(env.GITHUB_REPOSITORY, { contents: "write", pull_requests: "write" });
      if (!t) throw new SafeError("GitHub App is not installed on this repository");
      return t;
    } : undefined,
  });
}

main().then((result) => {
  log(`Result: ${result}`);
  process.exit(result === "failed" ? 1 : 0);
}, fail);
