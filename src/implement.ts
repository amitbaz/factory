import { secrets } from "./secrets.ts"; // first
import { readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCode, Output, run } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { z } from "zod";
import { createGh, createGit, createPr } from "./git.ts";
import { createLinear } from "./linear.ts";
import { muted } from "./mute.ts";
import { resultSchema } from "./outcome.ts";
import { setupCommand } from "./prompt.ts";
import { AGENT_TIMEOUT_MS, bindLinear, payloadSchema, runTicket } from "./run.ts";
import { describeError } from "./safe-error.ts";

// Step names and error classes only: this log is public on public repositories.
const log = (step: string, err?: unknown) =>
  err === undefined ? console.log(step) : console.error(`${step} failed: ${describeError(err)}`);

function fail(err: unknown): never {
  log("implement", err);
  process.exit(1);
}
// Node would print the whole error.
process.on("uncaughtException", fail);

const text = z.string().min(1);

async function main() {
  const { linearClientId, linearClientSecret, claudeToken, ghToken } = z.object({
    linearClientId: text, linearClientSecret: text, claudeToken: text, ghToken: text,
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

  return runTicket(payload, {
    linear: bindLinear(createLinear({ clientId: linearClientId, clientSecret: linearClientSecret })),
    git: createGit(config, gh),
    pr: createPr(config, gh),
    runAgent: ({ branch, prompt, setup, signal }) => muted(async () => (await run({
      cwd: env.TARGET_DIR,
      // Capture follows symlinks out of the sandbox and a retry copies the file back in, so a hostile agent could read host files.
      agent: claudeCode("claude-opus-5-5", { captureSessions: false }),
      sandbox: bwrap({ env: { CLAUDE_CODE_OAUTH_TOKEN: claudeToken } }),
      branchStrategy: { type: "branch", branch },
      prompt,
      hooks: { sandbox: { onSandboxReady: [{ command: setup, timeoutMs: 900_000 }] } },
      output: Output.object({ tag: "result", schema: resultSchema }),
      logging: { type: "file", path: join(env.RUNNER_TEMP, "agent.log") },
      idleTimeoutSeconds: AGENT_TIMEOUT_MS / 1000,
      signal,
    })).output),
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
  });
}

main().then((result) => {
  log(`Result: ${result}`);
  process.exit(result === "failed" ? 1 : 0);
}, fail);
