import { test } from "node:test";
import assert from "node:assert/strict";
import { PR_TIMEOUT_MS, writePr } from "../../src/stations/pr.ts";
import type { PrText } from "../../src/pr-body.ts";
import type { AgentInput, Kit } from "../../src/foreman.ts";

const text: PrText = { title: "Add it", why: "Because.", summary: "", decisions: "", mergeDanger: "**Door:** two-way" };
const B = "b".repeat(40), C = "c".repeat(40);
const o = { branch: "amy/eng-1", head: B, prompt: "write it", limitMs: PR_TIMEOUT_MS };

function setup(run: (a: AgentInput) => Promise<PrText>, head: () => Promise<string> = async () => B) {
  const logs: string[] = [], seen = { branch: "", prompt: "", limit: 0 }, resets: [string, string][] = [];
  let runs = 0;
  const kit: Pick<Kit, "log" | "watch"> = {
    log: (step) => { logs.push(step); },
    watch: async (branch, prompt, limit, agent) => {
      Object.assign(seen, { branch, prompt, limit });
      return agent({ branch, prompt, signal: new AbortController().signal });
    },
  };
  const git = { head, resetBranch: async (b: string, sha: string) => { resets.push([b, sha]); } };
  return { kit, deps: { git, runPr: async (a: AgentInput) => { runs++; return run(a); } }, logs, seen, resets, runs: () => runs };
}

test("writePr: runs on the branch with the limit and returns the parsed text; logs [\"running the PR writer\"]", async () => {
  const s = setup(async () => text);
  assert.deepEqual(await writePr(s.kit, s.deps, o), text);
  assert.deepEqual(s.seen, { branch: "amy/eng-1", prompt: "write it", limit: PR_TIMEOUT_MS });
  assert.deepEqual(s.logs, ["running the PR writer"]);
});

test("writePr: the agent fails → null; logs [\"running the PR writer\", \"the PR writer\"]", async () => {
  for (const run of [async () => { throw new Error("boom"); }, async () => ({ ...text, title: "" })]) {
    const s = setup(run);
    assert.equal(await writePr(s.kit, s.deps, o), null);
    assert.deepEqual(s.logs, ["running the PR writer", "the PR writer"]);
  }
});

test("writePr: no time left → null, agent not run", async () => {
  const s = setup(async () => text);
  assert.equal(await writePr(s.kit, s.deps, { ...o, limitMs: 0 }), null);
  assert.equal(s.runs(), 0);
  assert.deepEqual(s.logs, []);
});

test("writePr: the writer moved the branch → reset to the head it was given, null", async () => {
  const s = setup(async () => text, async () => C);
  assert.equal(await writePr(s.kit, s.deps, o), null);
  assert.deepEqual(s.resets, [["amy/eng-1", B]]);
  assert.deepEqual(s.logs, ["running the PR writer", "the PR writer moved the branch"]);
});

test("writePr: the branch moved even though the agent failed → still reset", async () => {
  const s = setup(async () => { throw new Error("secret"); }, async () => C);
  assert.equal(await writePr(s.kit, s.deps, o), null);
  assert.deepEqual(s.resets, [["amy/eng-1", B]]);
  assert.deepEqual(s.logs, ["running the PR writer", "the PR writer", "the PR writer moved the branch"]);
});

test("writePr: a failed head read or reset is logged and the text does not count", async () => {
  const noHead = setup(async () => text, async () => { throw new Error("secret"); });
  assert.equal(await writePr(noHead.kit, noHead.deps, o), null);
  assert.deepEqual(noHead.logs, ["running the PR writer", "the PR writer"]);
  const noReset = setup(async () => text, async () => C);
  noReset.deps.git.resetBranch = async () => { throw new Error("secret"); };
  assert.equal(await writePr(noReset.kit, noReset.deps, o), null);
  assert.deepEqual(noReset.logs, ["running the PR writer", "the PR writer moved the branch", "the PR writer"]);
});
