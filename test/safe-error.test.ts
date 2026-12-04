import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError, SafeError } from "../src/safe-error.ts";

const named = (name: string, message: string) => Object.assign(new Error(message), { name });

test("a SafeError is logged with its message, any other error by class name", () => {
  assert.equal(describeError(new SafeError("Linear request failed: HTTP 500")), "SafeError: Linear request failed: HTTP 500");
  assert.equal(describeError(new Error("ticket text")), "Error");
  assert.equal(describeError("x"), "string");
});

test("sandcastle's fixed structured-output messages are logged, nothing else from that class", () => {
  for (const cause of ["not found in agent output", "contains invalid JSON", "failed schema validation"]) {
    const m = `Structured output tag <result> ${cause}`;
    assert.equal(describeError(named("StructuredOutputError", m)), `StructuredOutputError: ${m}`);
  }
  assert.equal(describeError(named("StructuredOutputError", "Structured output tag <result> not found in agent output: ticket text")), "StructuredOutputError");
  assert.equal(describeError(named("StructuredOutputError", "Structured output tag <ticket text> contains invalid JSON")), "StructuredOutputError");
  assert.equal(describeError(named("OtherError", "Structured output tag <result> contains invalid JSON")), "OtherError");
});
