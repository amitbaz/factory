import { test } from "node:test";
import assert from "node:assert/strict";
import { checkConditions, hasReadyLabel, sameRepo, type Checkable, type Label } from "../src/conditions.ts";

const ready: Checkable = {
  delegateId: "app", stateType: "unstarted",
  labels: [{ name: "ready-for-agent", parent: "Role" }, { name: "repo:acme/app", parent: null }],
};
const withRepo = (...labels: Label[]) => ({ ...ready, labels: [ready.labels[0], ...labels] });

test("ready ticket passes", () =>
  assert.deepEqual(checkConditions(ready, "app"), { ok: true, repo: "acme/app", ready: true }));
for (const l of [{ name: "acme/app", parent: "repo" }, { name: "app", parent: "repo:acme" }])
  test(`grouped label ${l.parent} > ${l.name}`, () =>
    assert.deepEqual(checkConditions(withRepo(l), "app"), { ok: true, repo: "acme/app", ready: true }));
test("no ready-for-agent label still passes, not ready", () =>
  assert.deepEqual(checkConditions({ ...ready, labels: [ready.labels[1]] }, "app"), { ok: true, repo: "acme/app", ready: false }));
for (const stateType of ["triage", "backlog", "unstarted"])
  test(`state type ${stateType} is accepted`, () =>
    assert.equal(checkConditions({ ...ready, stateType }, "app").ok, true));
for (const stateType of ["completed", "canceled"])
  test(`state type ${stateType} is refused`, () => {
    const c = checkConditions({ ...ready, stateType }, "app");
    assert.ok(!c.ok && c.missing.includes("Move the ticket to Todo, Backlog or Triage."));
  });
test("hasReadyLabel", () => {
  assert.equal(hasReadyLabel([{ name: "ready-for-agent", parent: "Role" }]), true);
  assert.equal(hasReadyLabel([]), false);
});
test("each unmet condition is named", () => {
  const c = checkConditions({ delegateId: null, stateType: "started", labels: [] }, "app");
  assert.equal(c.ok, false);
  assert.equal(c.ok === false && c.missing.length, 3);
});
const RUNNING = "This ticket is In Progress or In Review. If a run is going, it did not get this message; moving the ticket would stop it. To start a new run, move the ticket to Todo and reply.";
test("delegated and started: says a run may be going, not just to move the ticket", () =>
  assert.deepEqual(checkConditions({ ...ready, stateType: "started" }, "app"), { ok: false, missing: [RUNNING] }));
for (const other of [{ stateType: "completed" }, { stateType: "started", delegateId: "someone" }])
  test(`${JSON.stringify(other)}: the plain state sentence`, () => {
    const c = checkConditions({ ...ready, ...other }, "app");
    assert.ok(!c.ok && c.missing.includes("Move the ticket to Todo, Backlog or Triage."));
  });
test("two repo labels are unmet", () =>
  assert.equal(checkConditions(withRepo({ name: "repo:a/b", parent: null }, { name: "repo:c/d", parent: null }), "app").ok, false));
for (const name of ["repo:acme", "repo:../x", "repo:a/b/c", "repo:a/b?x=1", "repo:a/.."])
  test(`malformed ${name} is unmet`, () =>
    assert.equal(checkConditions(withRepo({ name, parent: null }), "app").ok, false));
test("a parent of repo:acme and a child of .. is unmet", () =>
  assert.equal(checkConditions(withRepo({ name: "..", parent: "repo:acme" }), "app").ok, false));
test("a trailing newline in the label is unmet", () =>
  assert.equal(checkConditions(withRepo({ name: "repo:a/b\n", parent: null }), "app").ok, false));
test("repo comparison ignores case", () => assert.ok(sameRepo("Acme/App", "acme/app")));
