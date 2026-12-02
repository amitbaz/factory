import { test } from "node:test";
import assert from "node:assert/strict";
import { checkConditions, designLabelId, hasDesignLabel, hasReadyLabel, sameRepo, type Checkable, type Label } from "../src/conditions.ts";

const ready: Checkable = {
  delegateId: "app", stateType: "unstarted", parent: null, blockers: [],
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
test("hasDesignLabel and designLabelId", () => {
  assert.equal(hasDesignLabel([{ id: "l1", name: "design", parent: null }]), true);
  assert.equal(hasDesignLabel([{ name: "repo:acme/app", parent: null }]), false);
  assert.equal(designLabelId([{ id: "l1", name: "design", parent: null }]), "l1");
  assert.equal(designLabelId([{ name: "design", parent: null }]), null);
  assert.equal(designLabelId([]), null);
});
test("each unmet condition is named", () => {
  const c = checkConditions({ ...ready, delegateId: null, stateType: "started", labels: [] }, "app");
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

const parent = (over: Partial<NonNullable<Checkable["parent"]>> = {}) =>
  ({ id: "p", identifier: "ABC-1", delegateId: null, stateType: "unstarted", ...over });
const BLOCKERS = "Finish its blockers first (ABC-2), or delegate the spec ABC-1 to build them together.";
test("no parent: an open blocker is ignored", () =>
  assert.equal(checkConditions({ ...ready, blockers: [{ id: "b", identifier: "ABC-2", stateType: "unstarted" }] }, "app").ok, true));
test("parent with an open blocker names only the open one", () =>
  assert.deepEqual(checkConditions({
    ...ready, parent: parent(),
    blockers: [{ id: "b", identifier: "ABC-2", stateType: "unstarted" }, { id: "c", identifier: "ABC-3", stateType: "completed" }],
  }, "app"), { ok: false, missing: [BLOCKERS] }));
test("parent with only finished blockers passes", () =>
  assert.equal(checkConditions({
    ...ready, parent: parent(),
    blockers: [{ id: "c", identifier: "ABC-3", stateType: "completed" }, { id: "d", identifier: "ABC-4", stateType: "canceled" }],
  }, "app").ok, true));
test("a spec being built by the app also builds this ticket", () =>
  assert.deepEqual(checkConditions({
    ...ready, parent: parent({ delegateId: "app", stateType: "started" }),
    blockers: [{ id: "b", identifier: "ABC-2", stateType: "unstarted" }],
  }, "app"), { ok: false, missing: ["Its spec ABC-1 is being built by me, and that run will build this ticket too."] }));
test("a started spec delegated to someone else does not trigger it", () =>
  assert.equal(checkConditions({ ...ready, parent: parent({ delegateId: "someone", stateType: "started" }) }, "app").ok, true));
