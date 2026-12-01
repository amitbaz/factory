// Throwaway probe (Verify first 2 and 3): does bwrap() work on a GitHub-hosted
// runner, and does /implement expand in a headless run with the hook-installed skills?
// Prints only the `skill` sentence and the commit count. Agent output goes to a log file.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCode, Output, run } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { z } from "zod";

// Take the token out of process.env so nothing else in this process can read it.
const CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
if (!CLAUDE_CODE_OAUTH_TOKEN) throw new Error("CLAUDE_CODE_OAUTH_TOKEN is not set");

const logPath = join(process.env.RUNNER_TEMP ?? ".", "probe-sandcastle.log");

try {
  const result = await run({
    // The workflow runs this from target/; factory/ is its sibling.
    cwd: process.cwd(),
    agent: claudeCode("claude-opus-5-5"),
    sandbox: bwrap({ env: { CLAUDE_CODE_OAUTH_TOKEN } }),
    branchStrategy: { type: "branch", branch: "probe/run" },
    hooks: {
      sandbox: {
        onSandboxReady: [
          {
            command: "npx -y skills@latest add mattpocock/skills -g -a claude-code -s '*' -y",
            timeoutMs: 600_000,
          },
        ],
      },
    },
    logging: { type: "file", path: logPath },
    prompt: [
      "/implement",
      "",
      "Create hello.txt in the repo root with one line of text and commit it. Linear, pushing and the PR are handled outside; do not do them.",
      "",
      'When done, reply with exactly: <result>{"skill": "<first sentence of the implement instructions you were given>"}</result>',
    ].join("\n"),
    output: Output.object({ tag: "result", schema: z.object({ skill: z.string() }) }),
  });
  console.log(`skill: ${result.output.skill}`);
  console.log(`commits: ${result.commits.length}`);
} catch (err) {
  // The full error may carry agent output, so it goes to the log file, not the Actions log.
  appendFileSync(logPath, `\nprobe error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  // Diagnostic for the throwaway probe only: prompt and target are public, the token is redacted.
  const msg = (err instanceof Error ? err.message : String(err)).replaceAll(CLAUDE_CODE_OAUTH_TOKEN, "[token]").replace(/sk-ant-[\w-]+/g, "[token]");
  console.error(msg.slice(0, 1500));
  console.error(`probe failed: ${err instanceof Error ? err.name : "unknown error"} (details in the log file)`);
  process.exit(1);
}
