import { test } from "node:test";
import assert from "node:assert/strict";
import { checkConditions, sameRepo, type Checkable, type Label } from "../src/conditions.ts";

const ready: Checkable = {
  delegateId: "app", stateType: "unstarted",
  labels: [{ name: "ready-for-agent", parent: "Role" }, { name: "repo:acme/app", parent: null }],
};
const withRepo = (...labels: Label[]) => ({ ...ready, labels: [ready.labels[0], ...labels] });

test("ready ticket passes", () =>
  assert.deepEqual(checkConditions(ready, "app"), { ok: true, repo: "acme/app" }));
for (const l of [{ name: "acme/app", parent: "repo" }, { name: "app", parent: "repo:acme" }])
  test(`grouped label ${l.parent} > ${l.name}`, () =>
    assert.deepEqual(checkConditions(withRepo(l), "app"), { ok: true, repo: "acme/app" }));
test("each unmet condition is named", () => {
  const c = checkConditions({ delegateId: null, stateType: "started", labels: [] }, "app");
  assert.equal(c.ok, false);
  assert.equal(c.ok === false && c.missing.length, 4);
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
