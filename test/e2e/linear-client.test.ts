import { test } from "node:test";
import assert from "node:assert/strict";
import { labelMatches, personalGql } from "../../src/e2e/linear-client.ts";

test("labelMatches: a repo label matches as typed or as Linear stores it under its group", () => {
  assert.equal(labelMatches({ name: "repo:someone/dummy", parent: null }, "repo:someone/dummy"), true);
  assert.equal(labelMatches({ name: "someone/dummy", parent: "repo" }, "repo:someone/dummy"), true);
  assert.equal(labelMatches({ name: "someone/dummy", parent: null }, "repo:someone/dummy"), false);
  assert.equal(labelMatches({ name: "e2e-test", parent: null }, "e2e-test"), true);
});

test("personalGql: a personal API key is sent as is, an OAuth token as a bearer token", async () => {
  const seen: string[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    seen.push((init.headers as Record<string, string>).Authorization);
    return new Response(JSON.stringify({ data: { ok: true } }));
  }) as typeof fetch;
  assert.deepEqual(await personalGql("lin_api_abc", fetchFn)(`query { ok }`), { ok: true });
  await personalGql("oauth-token", fetchFn)(`query { ok }`);
  assert.deepEqual(seen, ["lin_api_abc", "Bearer oauth-token"]);
});

test("personalGql: GraphQL errors and HTTP failures throw", async () => {
  const reply = (body: object, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  await assert.rejects(personalGql("k", reply({ errors: [{ message: "Entity not found" }] }))(`query { x }`), /Entity not found/);
  await assert.rejects(personalGql("k", reply({}, 401))(`query { x }`), /HTTP 401/);
});
