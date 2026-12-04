import { test } from "node:test";
import assert from "node:assert/strict";
import { assertLog, assertNoTicketText, LogCheckFailed } from "../../src/e2e/log-checks.ts";

const prefix = "start\tRun the ticket through the factory\t2026-12-04T18:00:00.0000000Z ";
const passing = [
  "creating the sandbox took 61.2s",
  "triage took 22.0s",
  "switching stations took 1.1s",
  "implement took 55.4s",
  "closing the sandbox took 0.8s",
  "Result: done",
].map((l) => prefix + l);
const want = { installs: 1, stations: ["triage", "implement"], result: "done" };

test("assertLog: passes a single-ticket log with one install, both stations and Result: done", () => {
  assertLog(passing, want);
});

test("assertLog: two sandbox creation lines fail", () => {
  const twice = [...passing, `${prefix}creating the sandbox took 58.0s`];
  assert.throws(() => assertLog(twice, want), (e: Error) => e instanceof LogCheckFailed && /expected 1 .* found 2/.test(e.message));
});

test("assertLog: switching and closing lines are not counted as installs", () => {
  assert.throws(() => assertLog(passing.filter((l) => !l.includes("creating")), want), /found 0/);
});

test("assertLog: a missing station line or a different result fails", () => {
  assert.throws(() => assertLog(passing.filter((l) => !l.includes("triage")), want), /no "triage took" line/);
  assert.throws(() => assertLog(passing.map((l) => l.replace("Result: done", "Result: failed")), want), /found "Result: failed"/);
  assert.throws(() => assertLog(passing.filter((l) => !l.includes("Result")), want), /no "Result:" line/);
});

test("assertNoTicketText: a log containing the title fails", () => {
  const title = "E2E check 1a2b3c: add a marker file";
  assert.throws(() => assertNoTicketText([...passing, prefix + title].join("\n"), [title, "Body text that is long enough"]),
    (e: Error) => e instanceof LogCheckFailed && /text 1 of 2/.test(e.message));
});

test("assertNoTicketText: one line of the body is enough to fail; short lines and a clean log pass", () => {
  const body = "Add a file named checks/1a2b3c.txt with the line ok.\n\nOk.\nChange nothing else in the repository.";
  assert.throws(() => assertNoTicketText(`${prefix}Change nothing else in the repository.`, [body]), /text 1 of 1/);
  assertNoTicketText(`${prefix}Ok.`, [body]);
  assertNoTicketText(passing.join("\n"), ["E2E check 1a2b3c: add a marker file", body, ""]);
});
