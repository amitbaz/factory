import { test } from "node:test";
import assert from "node:assert/strict";
import { verifySignature, parseEvent } from "../src/webhook.ts";
import { sign } from "./sign.ts";

test("a good signature passes", async () =>
  assert.equal(await verifySignature("{}", await sign("{}", "s"), "s"), true));
test("a changed body fails", async () =>
  assert.equal(await verifySignature("{ }", await sign("{}", "s"), "s"), false));
test("a wrong secret fails", async () =>
  assert.equal(await verifySignature("{}", await sign("{}", "s"), "t"), false));
for (const [name, header] of [["missing", null], ["empty", ""], ["non-hex", "zz".repeat(32)], ["odd length", "abc"]] as const)
  test(`a ${name} header fails`, async () => assert.equal(await verifySignature("{}", header, "s"), false));

const NOW = 1_800_000_000_000;
const event = (over: Record<string, unknown> = {}) => ({
  type: "AgentSessionEvent", action: "created",
  agentSession: { id: "sess", issueId: "iss", status: "pending" },
  appUserId: "app", createdAt: "2026-12-01T10:00:00.000Z", webhookTimestamp: NOW, ...over,
});

test("a created event is parsed", () =>
  assert.deepEqual(parseEvent(event(), NOW), {
    action: "created", sessionId: "sess", issueId: "iss", appUserId: "app", stop: false,
    createdAt: "2026-12-01T10:00:00.000Z",
  }));
test("a session without an issue has issueId null", () =>
  assert.equal((parseEvent(event({ agentSession: { id: "sess", issueId: null } }), NOW) as { issueId: unknown }).issueId, null));
test("a 61-second-old event is ignored", () =>
  assert.ok("ignore" in parseEvent(event({ webhookTimestamp: NOW - 61_000 }), NOW)));
test("a 59-second-old event is accepted", () =>
  assert.ok(!("ignore" in parseEvent(event({ webhookTimestamp: NOW - 59_000 }), NOW))));
test("an Issue event is ignored", () =>
  assert.ok("ignore" in parseEvent(event({ type: "Issue" }), NOW)));
test("a prompted event with signal stop has stop: true", () => {
  const e = parseEvent(event({ action: "prompted", agentActivity: { signal: "stop" } }), NOW);
  assert.ok(!("ignore" in e) && e.stop && e.action === "prompted");
});
test("a prompted reply is not a stop", () => {
  const e = parseEvent(event({ action: "prompted", agentActivity: { signal: null } }), NOW);
  assert.ok(!("ignore" in e) && !e.stop);
});
for (const [name, body] of [
  ["null", null], ["a string", "x"], ["an array", []], ["no session", event({ agentSession: undefined })],
  ["a numeric session id", event({ agentSession: { id: 5 } })], ["an empty session id", event({ agentSession: { id: "" } })],
  ["an unknown action", event({ action: "deleted" })], ["no appUserId", event({ appUserId: undefined })],
  ["a numeric issueId", event({ agentSession: { id: "s", issueId: 5 } })],
  ["a bad createdAt", event({ createdAt: "yesterday" })], ["no timestamp", event({ webhookTimestamp: undefined })],
  ["a string timestamp", event({ webhookTimestamp: String(NOW) })],
] as const)
  test(`${name} is ignored, not thrown`, () => assert.ok("ignore" in parseEvent(body, NOW)));
