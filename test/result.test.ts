import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { extractResult } from "../src/result.ts";
import { describeError } from "../src/safe-error.ts";

const schema = z.object({ status: z.literal("done"), n: z.number() });
const failsWith = (stdout: string, cause: string) => {
  let err: unknown;
  try { extractResult(stdout, "result", schema); } catch (e) { err = e; }
  assert.ok(err instanceof Error, "should throw");
  assert.equal(err.name, "StructuredOutputError");
  assert.equal(err.message, `Structured output tag <result> ${cause}`);
  assert.equal(describeError(err), `StructuredOutputError: Structured output tag <result> ${cause}`);
  assert.ok(!JSON.stringify(err).includes("secret") && !String(err.stack).includes("secret"));
  assert.equal(err.cause, undefined);
};

test("extractResult: reads and validates the tag", () => {
  assert.deepEqual(extractResult('Done.\n<result>\n{"status":"done","n":1}\n</result>\n', "result", schema), { status: "done", n: 1 });
});

test("extractResult: a code fence around the JSON is unwrapped", () => {
  assert.deepEqual(extractResult('<result>\n```json\n{"status":"done","n":2}\n```\n</result>', "result", schema), { status: "done", n: 2 });
  assert.deepEqual(extractResult('<result>```\n{"status":"done","n":3}\n```</result>', "result", schema), { status: "done", n: 3 });
});

test("extractResult: the last complete tag wins, an unclosed one after it is ignored", () => {
  const out = 'Draft: <result>{"status":"done","n":1}</result>\nFinal: <result>{"status":"done","n":2}</result>\n<result>{"secret"';
  assert.deepEqual(extractResult(out, "result", schema), { status: "done", n: 2 });
});

test("extractResult: fixed messages for missing tag, invalid JSON and schema mismatch, with nothing from the output", () => {
  failsWith("secret text, no tag", "not found in agent output");
  failsWith("<result>secret", "not found in agent output");
  failsWith("<result>{secret}</result>", "contains invalid JSON");
  failsWith('<result>{"status":"secret","n":1}</result>', "failed schema validation");
});
