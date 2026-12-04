// npm run e2e -- --ref <branch|main> [--scenario name,...]
// Runs on a person's machine, never in the factory: it holds the target repo while it runs.
import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { createE2eGitHub } from "./github-client.ts";
import { createE2eLinear, personalGql } from "./linear-client.ts";
import { SCENARIOS } from "./scenarios/index.ts";
import { runSuite } from "./suite.ts";

const USAGE = `usage: npm run e2e -- --ref <branch|main> [--scenario ${SCENARIOS.map((s) => s.name).join(",")}]`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { ref: { type: "string" }, scenario: { type: "string" }, help: { type: "boolean" } } });
  if (values.help || !values.ref) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  const config = loadConfig(process.env);
  // Child processes get a minimal env anyway; the secrets leave process.env all the same.
  delete process.env.E2E_LINEAR_API_KEY;
  delete process.env.E2E_GITHUB_TOKEN;

  const { code } = await runSuite({
    linear: createE2eLinear(personalGql(config.linearKey)),
    github: createE2eGitHub(config.githubToken, { sleep }),
    config,
    scenarios: SCENARIOS,
    now: Date.now,
    sleep,
    print: (line) => console.log(line),
    onInterrupt(handler) {
      const signals = ["SIGINT", "SIGTERM"] as const;
      for (const s of signals) process.on(s, handler);
      return () => { for (const s of signals) process.off(s, handler); };
    },
    exit: (c) => process.exit(c),
  }, { ref: values.ref, only: values.scenario?.split(",").map((s) => s.trim()).filter(Boolean) });
  return code;
}

main().then((code) => process.exit(code), (err) => {
  console.error(`e2e: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
