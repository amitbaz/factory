import { test } from "node:test";
import assert from "node:assert/strict";
import { MERGE_TIMEOUT_MS, merge } from "../../src/stations/merge.ts";

test("merge station: builds safe merge prompt, runs on target branch, and validates output", async () => {
  const logs: string[] = [];
  let seenBranch = "";
  let seenPrompt = "";
  let seenTimeout = 0;

  const res = await merge(
    [
      { branch: "amy/spec-2", identifier: "SPEC-2", id: "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02" },
    ],
    "amy/spec-1",
    {
      log: (s) => logs.push(s),
      watch: async (branch, prompt, limitMs, agent) => {
        seenBranch = branch;
        seenPrompt = prompt;
        seenTimeout = limitMs;
        return agent({ branch, prompt, signal: new AbortController().signal });
      },
    },
    { runMerge: async () => ({ unmergedReason: "Conflict in router.ts", checks: [{ command: "npm test", result: "41 passed" }] }) },
  );

  assert.deepEqual(logs, ["running the merger"]);
  assert.equal(seenBranch, "amy/spec-1");
  assert.equal(seenTimeout, MERGE_TIMEOUT_MS);
  assert.ok(seenPrompt.includes('git merge --no-ff -m "Merge SPEC-2" -m "Factory-Ticket: 5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02" amy/spec-2'));
  assert.deepEqual(res, { unmergedReason: "Conflict in router.ts", checks: [{ command: "npm test", result: "41 passed" }] });
  assert.ok(seenPrompt.includes("report them as `checks`"));
});

test("merge station: a result without checks parses with none", async () => {
  const kit = { log: () => {}, watch: async <T>(branch: string, prompt: string, _ms: number, agent: (a: { branch: string; prompt: string; signal: AbortSignal }) => Promise<T>) =>
    agent({ branch, prompt, signal: new AbortController().signal }) };
  const res = await merge([{ branch: "amy/spec-2", identifier: "SPEC-2", id: "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02" }], "amy/spec-1", kit,
    { runMerge: async () => ({ unmergedReason: "" }) as never });
  assert.deepEqual(res, { unmergedReason: "", checks: [] });
});
