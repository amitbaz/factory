import { test } from "node:test";
import assert from "node:assert/strict";
import type { Child } from "../../../src/linear.ts";
import { planWave } from "../../../src/lines/ship-spec/graph.ts";

let order = 0;
function child(id: string, blockers: Child["blockers"] | string[] = [], stateType = "unstarted", sortOrder = order++): Child {
  return {
    id, identifier: id.toUpperCase(), url: "", title: id, branchName: id,
    state: { id: stateType, name: stateType, type: stateType, position: 0 }, teamStates: [], sortOrder,
    blockers: blockers.map((b) => typeof b === "string" ? { id: b, identifier: b, url: "", stateType: "unstarted" } : b),
  };
}
const ids = (cs: Child[]) => cs.map((c) => c.id);
const none = () => ({ merged: new Set<string>(), setAside: new Set<string>(), ours: new Set<string>() });

test("chain: only the head is ready", () => {
  const g = planWave([child("a"), child("b", ["a"]), child("c", ["b"])], none());
  assert.deepEqual(ids(g.wave), ["a"]);
  assert.deepEqual(ids(g.waiting), ["b", "c"]);
});

test("merged blocker frees its dependents", () => {
  const g = planWave([child("a"), child("b", ["a"]), child("c", ["b"])], { ...none(), merged: new Set(["a"]) });
  assert.deepEqual(ids(g.wave), ["b"]);
});

test("fan-out: siblings share a wave, in sortOrder", () => {
  const g = planWave([child("a"), child("b", ["a"], "unstarted", 2), child("c", ["a"], "unstarted", 1)], { ...none(), merged: new Set(["a"]) });
  assert.deepEqual(ids(g.wave), ["c", "b"]);
});

test("max caps the wave", () => {
  const cs = Array.from({ length: 7 }, (_, i) => child(`k${i}`));
  const g = planWave(cs, none(), 5);
  assert.equal(g.wave.length, 5);
  assert.equal(g.waiting.length, 2);
});

test("outside blocker counts only when finished", () => {
  const open = { id: "x", identifier: "X", url: "", stateType: "unstarted" };
  assert.deepEqual(ids(planWave([child("a", [open])], none()).waiting), ["a"]);
  const g = planWave([child("a", [{ ...open, stateType: "completed" }])], none());
  assert.deepEqual(ids(g.wave), ["a"]);
});

test("set-aside closes over dependents", () => {
  const g = planWave([child("a"), child("b", ["a"]), child("c", ["b"])], { ...none(), setAside: new Set(["a"]) });
  assert.deepEqual([...g.setAside].sort(), ["a", "b", "c"]);
  assert.deepEqual(g.wave, []);
});

test("busy: started and not ours", () => {
  const cs = [child("a", [], "started")];
  const g = planWave(cs, none());
  assert.deepEqual(ids(g.busy), ["a"]);
  assert.deepEqual(g.wave, []);
  assert.deepEqual(ids(planWave(cs, { ...none(), ours: new Set(["a"]) }).wave), ["a"]);
});

test("finished and merged children are skipped; all of them means done", () => {
  const g = planWave([child("a", [], "completed"), child("b")], { ...none(), merged: new Set(["b"]) });
  assert.equal(g.done, true);
  assert.deepEqual(g.wave, []);
});

test("cycle: neither is ready, both wait", () => {
  const g = planWave([child("a", ["b"]), child("b", ["a"])], none());
  assert.deepEqual(g.wave, []);
  assert.deepEqual(ids(g.waiting), ["a", "b"]);
  assert.equal(g.done, false);
});
