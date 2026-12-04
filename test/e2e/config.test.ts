import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, isRef, loadConfig } from "../../src/e2e/config.ts";

const full = {
  E2E_TARGET_REPO: "someone/dummy", E2E_LINEAR_TEAM: "ENG", E2E_MARKER_LABEL: "e2e",
  E2E_FOREMAN: "Foreman", E2E_APP_BOT: "foreman-app[bot]",
  E2E_LINEAR_API_KEY: "lin_api_x", E2E_GITHUB_TOKEN: "ghp_x",
};

test("loadConfig: fills defaults from the required values", () => {
  const c = loadConfig(full);
  assert.equal(c.repoLabel, "repo:someone/dummy");
  assert.equal(c.callerPath, ".github/workflows/factory.yml");
  assert.equal(c.restoreRef, "main");
  assert.equal(c.runTimeoutMs, 60 * 60_000);
});

test("loadConfig: names every missing value", () => {
  assert.throws(() => loadConfig({ ...full, E2E_TARGET_REPO: "", E2E_LINEAR_API_KEY: undefined, E2E_APP_BOT: "  " }),
    (e: Error) => e instanceof ConfigError && e.message.includes("missing E2E_TARGET_REPO, E2E_APP_BOT, E2E_LINEAR_API_KEY"));
});

test("loadConfig: rejects a malformed repo or timeout", () => {
  assert.throws(() => loadConfig({ ...full, E2E_TARGET_REPO: "dummy" }), /owner\/name/);
  assert.throws(() => loadConfig({ ...full, E2E_RUN_TIMEOUT_MINUTES: "soon" }), /E2E_RUN_TIMEOUT_MINUTES/);
});

test("isRef: accepts branches, rejects what could break the caller's YAML", () => {
  for (const ok of ["main", "baz-174-e2e", "feature/x.y"]) assert.equal(isRef(ok), true, ok);
  for (const bad of ["", "-x", "a b", "a..b", "x#y", "x\ny", "x'"]) assert.equal(isRef(bad), false, bad);
});
