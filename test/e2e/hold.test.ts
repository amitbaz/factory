import { test } from "node:test";
import assert from "node:assert/strict";
import { holdTarget, LOCK_BRANCH, pinCaller, pinOf, TargetHeld } from "../../src/e2e/hold.ts";
import { CALLER, MAIN_CALLER, REPO, fakeGitHub } from "./fakes.ts";

const opts = { repo: REPO, callerPath: CALLER, restoreRef: "main", staleMs: 60_000, note: "me", log: () => {} };

test("pinCaller: moves the one run.yml pin and nothing else", () => {
  const pinned = pinCaller(MAIN_CALLER, "baz-174-e2e");
  assert.equal(pinOf(pinned), "baz-174-e2e");
  assert.equal(pinned.replace("baz-174-e2e", "main"), MAIN_CALLER);
  assert.throws(() => pinCaller("jobs: {}", "x"), /found 0/);
});

test("holdTarget: pins the caller, and release points it back at main and drops the lock", async () => {
  const gh = fakeGitHub();
  const hold = await holdTarget({ ...opts, github: gh.github, ref: "feature", now: () => 0 });
  assert.equal(pinOf(gh.caller()), "feature");
  assert.equal(gh.locked(), true);
  await hold.release();
  await hold.release(); // a signal and the finally block may both call it
  assert.equal(gh.caller(), MAIN_CALLER);
  assert.deepEqual(gh.calls, ["lock", `write ${CALLER}`, `write ${CALLER}`, "unlock"]);
});

test("holdTarget: release moves only the pin back, keeping other edits made to the caller meanwhile", async () => {
  const gh = fakeGitHub();
  const hold = await holdTarget({ ...opts, github: gh.github, ref: "feature", now: () => 0 });
  const { sha } = gh.files.get(CALLER)!;
  gh.files.set(CALLER, { content: `# edited by hand\n${gh.caller()}`, sha });
  await hold.release();
  assert.equal(gh.caller(), `# edited by hand\n${MAIN_CALLER}`);
});

test("holdTarget: a held lock is refused before any change to the target, with how to free it", async () => {
  const gh = fakeGitHub({ lock: { note: "other run", createdAt: 0 } });
  await assert.rejects(holdTarget({ ...opts, github: gh.github, ref: "feature", now: () => 30_000 }),
    (e: Error) => e instanceof TargetHeld && e.message.includes("other run") && e.message.includes(LOCK_BRANCH));
  assert.deepEqual(gh.calls, []);
  assert.equal(gh.caller(), MAIN_CALLER);
});

test("holdTarget: a stale lock is taken over", async () => {
  const gh = fakeGitHub({ lock: { note: "killed run", createdAt: 0 } });
  const hold = await holdTarget({ ...opts, github: gh.github, ref: "feature", now: () => 120_000 });
  assert.deepEqual(gh.calls, ["unlock", "lock", `write ${CALLER}`]);
  await hold.release();
});

test("holdTarget: a caller without a pin releases the lock and changes nothing", async () => {
  const gh = fakeGitHub();
  gh.files.set(CALLER, { content: "jobs: {}", sha: "s0" });
  await assert.rejects(holdTarget({ ...opts, github: gh.github, ref: "feature", now: () => 0 }), /found 0/);
  assert.deepEqual(gh.calls, ["lock", "unlock"]);
});
