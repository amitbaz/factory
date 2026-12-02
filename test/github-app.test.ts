import { test } from "node:test";
import assert from "node:assert/strict";
import { SafeError } from "../src/safe-error.ts";
import { createGitHubApp } from "../src/github-app.ts";

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const pair = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const pem = `-----BEGIN PRIVATE KEY-----\n${
  b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).match(/.{1,64}/g)!.join("\n")
}\n-----END PRIVATE KEY-----\n`;

type Req = { url: string; init: RequestInit };
type Reply = { status: number; body?: unknown };
function fakeFetch(replies: Record<string, Reply>) {
  const reqs: Req[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    reqs.push({ url: String(url), init: init ?? {} });
    const r = replies[`${init?.method ?? "GET"} ${String(url)}`] ?? { status: 599 };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), { status: r.status });
  }) as typeof fetch;
  return { reqs, fetchFn };
}
const happy = {
  "GET https://api.github.com/repos/acme/app/installation": { status: 200, body: { id: 42 } },
  "POST https://api.github.com/app/installations/42/access_tokens": { status: 201, body: { token: "ghs_tok" } },
  "POST https://api.github.com/repos/acme/app/dispatches": { status: 204 },
};
const payload = { issueId: "i", issueIdentifier: "ENG-1", sessionId: "s", requestedAt: "2026-12-01T10:00:00.000Z" };
const hdr = (r: Req) => r.init.headers as Record<string, string>;

test("dispatch signs a verifiable app JWT with iat, exp and iss", async () => {
  const { reqs, fetchFn } = fakeFetch(happy);
  const before = Math.floor(Date.now() / 1000);
  assert.equal(await createGitHubApp("123", pem, fetchFn).dispatch("acme/app", payload), "sent");
  const jwt = hdr(reqs[0]).Authorization.replace("Bearer ", "");
  const [h, p, sig] = jwt.split(".");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(unb64url(h))), { alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(new TextDecoder().decode(unb64url(p)));
  assert.equal(claims.iss, "123");
  assert.ok(claims.iat >= before - 60 && claims.iat <= before + 5);
  assert.equal(claims.exp - claims.iat, 600);
  assert.ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pair.publicKey, unb64url(sig), new TextEncoder().encode(`${h}.${p}`)));
});

test("the installation token is limited to the repo and contents write", async () => {
  const { reqs, fetchFn } = fakeFetch(happy);
  await createGitHubApp("123", pem, fetchFn).dispatch("acme/app", payload);
  assert.deepEqual(JSON.parse(String(reqs[1].init.body)), { repositories: ["app"], permissions: { contents: "write" } });
});

test("the dispatch uses the installation token and sends only the payload", async () => {
  const { reqs, fetchFn } = fakeFetch(happy);
  await createGitHubApp("123", pem, fetchFn).dispatch("acme/app", payload);
  assert.equal(reqs.length, 3);
  assert.equal(hdr(reqs[2]).Authorization, "Bearer ghs_tok");
  assert.deepEqual(JSON.parse(String(reqs[2].init.body)), { event_type: "implement-ticket", client_payload: payload });
  for (const r of reqs) {
    assert.equal(hdr(r)["User-Agent"], "factory");
    assert.equal(hdr(r).Accept, "application/vnd.github+json");
  }
});

test("a 404 on the installation is not-installed", async () => {
  const { reqs, fetchFn } = fakeFetch({ ...happy, "GET https://api.github.com/repos/acme/app/installation": { status: 404 } });
  assert.equal(await createGitHubApp("123", pem, fetchFn).dispatch("acme/app", payload), "not-installed");
  assert.equal(reqs.length, 1);
});

test("a non-204 dispatch throws, naming the status only", async () => {
  const { fetchFn } = fakeFetch({ ...happy, "POST https://api.github.com/repos/acme/app/dispatches": { status: 422, body: { message: "secret detail" } } });
  await assert.rejects(createGitHubApp("123", pem, fetchFn).dispatch("acme/app", payload), (e: Error) =>
    e instanceof SafeError && /422/.test(e.message) && !/secret detail/.test(e.message));
});

test("other installation or token failures throw", async () => {
  for (const key of ["GET https://api.github.com/repos/acme/app/installation", "POST https://api.github.com/app/installations/42/access_tokens"])
    await assert.rejects(createGitHubApp("123", pem, fakeFetch({ ...happy, [key]: { status: 500 } }).fetchFn).dispatch("acme/app", payload));
});

test("a PKCS#1 key throws a conversion hint", () =>
  assert.throws(() => createGitHubApp("123", "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----", fakeFetch({}).fetchFn),
    (e: Error) => e instanceof SafeError && /convert the key to PKCS#8/.test(e.message)));

test("installation and token status errors are SafeErrors", async () => {
  for (const key of ["GET https://api.github.com/repos/acme/app/installation", "POST https://api.github.com/app/installations/42/access_tokens"])
    await assert.rejects(createGitHubApp("123", pem, fakeFetch({ ...happy, [key]: { status: 500 } }).fetchFn).dispatch("acme/app", payload),
      (e: Error) => e instanceof SafeError && /500/.test(e.message));
});

test("a key stored with literal \\n sequences still works", async () => {
  const { fetchFn } = fakeFetch(happy);
  assert.equal(await createGitHubApp("123", pem.replace(/\n/g, "\\n"), fetchFn).dispatch("acme/app", payload), "sent");
});

test("installationToken: limited to the repo and the permissions asked for", async () => {
  const { reqs, fetchFn } = fakeFetch(happy);
  assert.equal(await createGitHubApp("123", pem, fetchFn).installationToken("acme/app", { contents: "write", pull_requests: "write" }), "ghs_tok");
  assert.deepEqual(JSON.parse(String(reqs[1].init.body)),
    { repositories: ["app"], permissions: { contents: "write", pull_requests: "write" } });
});

test("installationToken: null when not installed", async () => {
  const { fetchFn } = fakeFetch({ ...happy, "GET https://api.github.com/repos/acme/app/installation": { status: 404 } });
  assert.equal(await createGitHubApp("123", pem, fetchFn).installationToken("acme/app", { contents: "write" }), null);
});

test("installationToken: a 422 (permission not accepted) is a SafeError naming the status only", async () => {
  const { fetchFn } = fakeFetch({ ...happy,
    "POST https://api.github.com/app/installations/42/access_tokens": { status: 422, body: { message: "secret detail" } } });
  await assert.rejects(createGitHubApp("123", pem, fetchFn).installationToken("acme/app", { contents: "write" }),
    (e: Error) => e instanceof SafeError && /422/.test(e.message) && !/secret detail/.test(e.message));
});

test("appSlug: reads the slug with the app JWT", async () => {
  const { reqs, fetchFn } = fakeFetch({ "GET https://api.github.com/app": { status: 200, body: { slug: "factory-amy" } } });
  assert.equal(await createGitHubApp("123", pem, fetchFn).appSlug(), "factory-amy");
  assert.match(hdr(reqs[0]).Authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
});

test("appSlug: a failure is a SafeError with the status", async () => {
  const { fetchFn } = fakeFetch({ "GET https://api.github.com/app": { status: 401 } });
  await assert.rejects(createGitHubApp("123", pem, fetchFn).appSlug(), (e: Error) => e instanceof SafeError && /401/.test(e.message));
});
