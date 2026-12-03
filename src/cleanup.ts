import { secrets } from "./secrets.ts"; // first
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createLinear } from "./linear.ts";
import { bindLinear, cleanup, payloadSchema, runStateSchema, type RunState } from "./foreman.ts";
import { describeError } from "./safe-error.ts";

function fail(err: unknown): never {
  console.error(`cleanup failed: ${describeError(err)}`);
  process.exit(1);
}
process.on("uncaughtException", fail);

const text = z.string().min(1);

// Missing means the run never got as far as changing the ticket.
function readState(path: string): RunState | null {
  try {
    return runStateSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

async function main() {
  const { linearClientId, linearClientSecret } = z.object({ linearClientId: text, linearClientSecret: text }).parse(secrets);
  const env = z.object({
    PAYLOAD: text, RUNNER_TEMP: text, GITHUB_REPOSITORY: text, GITHUB_SERVER_URL: text, GITHUB_RUN_ID: text,
    FACTORY_ROLE: z.string().optional(),
  }).parse(process.env);
  // Each job has its own runner, so this is the state of this job's role.
  const state = readState(join(env.RUNNER_TEMP, "run-state.json"));
  // A builder without state moved nothing, and the merge job reports its ticket; the spec's run goes on.
  if (!state && env.FACTORY_ROLE === "build") return;
  await cleanup(state, payloadSchema.parse(JSON.parse(env.PAYLOAD)), {
    linear: bindLinear(createLinear({ clientId: linearClientId, clientSecret: linearClientSecret })),
    runUrl: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
  });
}

main().then(() => console.log("Cleanup finished"), fail);
