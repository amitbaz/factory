import { test } from "node:test";
import assert from "node:assert/strict";
import { createE2eLinear, labelMatches, personalGql } from "../../src/e2e/linear-client.ts";
import type { Gql } from "../../src/linear.ts";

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

test("session and replyInSession: the thread is the root comment's replies, and a reply is a comment under that root", async () => {
  const sent: { query: string; variables: any }[] = [];
  const gql = (async (query: string, variables: any) => {
    sent.push({ query, variables });
    if (query.includes("comments(first: 100)")) return { issue: { comments: { nodes: [
      { id: "other", body: "hello", parent: null, agentSession: null },
      { id: "root", body: "This thread is for an agent session with Hopper.", parent: null, agentSession: { id: "s1" } },
    ] } } };
    if (query.includes("children(first")) return { comment: { children: { nodes: [
      { body: "second", createdAt: "2026-12-04T10:02:00Z", user: null },
      { body: "first", createdAt: "2026-12-04T10:01:00Z", user: { id: "app" } },
    ] } } };
    if (query.includes("agentSession(id")) return { agentSession: { activities: { nodes: [
      { createdAt: "2026-12-04T10:03:00Z", content: { __typename: "AgentActivityElicitationContent", body: "Which?" } },
      { createdAt: "2026-12-04T10:00:00Z", content: { __typename: "AgentActivityThoughtContent", body: "Reading" } },
    ] } } };
    return { commentCreate: { success: true } };
  }) as unknown as Gql;
  const linear = createE2eLinear(gql);
  assert.deepEqual(await linear.session("i1"), {
    replies: [{ authorId: "app", body: "first" }, { authorId: null, body: "second" }],
    activities: [{ type: "thought", body: "Reading" }, { type: "elicitation", body: "Which?" }],
  });
  await linear.replyInSession("i1", "Take all my picks");
  assert.deepEqual(sent.at(-1)!.variables, { input: { issueId: "i1", parentId: "root", body: "Take all my picks" } });
});

test("session and replyInSession: with no thread there is no session, and a reply throws", async () => {
  const gql = (async () => ({ issue: { comments: { nodes: [] } } })) as unknown as Gql;
  const linear = createE2eLinear(gql);
  assert.equal(await linear.session("i1"), null);
  await assert.rejects(linear.replyInSession("i1", "hi"), /no agent session thread/);
});
