# App token for finished runs: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In a repo with `FACTORY_APP_ID` and `FACTORY_APP_PRIVATE_KEY`, a finished run pushes and opens its PR with a GitHub App installation token, so CI starts without approval. Everything else stays as it is today.

**Architecture:** `src/github-app.ts` gains `installationToken` and `appSlug`, and `dispatch` is rebuilt on top of them. `runTicket` gets an optional `appToken()` dependency. It calls it only when the outcome is `done`, right before the push, and passes the token to `git.push` and `pr.create`/`pr.update`. If the call fails, it uses `GITHUB_TOKEN` and adds a note to the closing message. `implement.ts` wires the secrets in and sets the bot's git identity before the agent runs.

**Tech Stack:** TypeScript run through tsx, `node:test`, zod, Web Crypto. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-app-token-ci-design.md`

## Global Constraints

- `src/github-app.ts` stays web-standards only (the worker imports it): no `node:` imports.
- Errors that may be logged are `SafeError` with fixed text or an HTTP status only. No response bodies, tokens or keys.
- The worker still asks for `{ contents: "write" }`. The runner asks for `{ contents: "write", pull_requests: "write" }`. Both are scoped to the one repo.
- Only a `done` outcome uses the App token. Blocked, stopped and failed runs push with `GITHUB_TOKEN`.
- `src/secrets.ts` stays the first import and deletes both new variables from `process.env`.
- Child processes use `execFile` with argument arrays; tokens travel only in the env.
- Local imports carry `.ts`. Tests: `npm test`. Types: `npm run typecheck`.

## Review Focus

1. **Only one of the two secrets is set, or a caller doesn't pass them** (`${{ secrets.X }}` is then `""`). Expected: exactly today's behavior, with no attempt to get a token. Owned by Task 4 and checked by reading the code (`implement.ts` has no tests).
2. **The installation hasn't accepted Pull requests: write** (GitHub returns 422 on the token request). Expected: the run uses `GITHUB_TOKEN`, the PR opens, and the closing message carries the fallback note. Pinned in Task 3 (the getter throws) and Task 1 (422 becomes a `SafeError` naming 422).
3. **The repo secret holds a PKCS#1 key, or a key with literal `\n`.** Expected: PKCS#1 falls back with the note, and does not crash at startup. Pinned in Task 4: `createGitHubApp` is called inside the async getter, so its synchronous throw becomes a rejection.
4. **The App token is used and opening the PR fails.** Expected: the "Allow GitHub Actions to create and approve pull requests" hint does not appear, because that setting doesn't affect App tokens. Pinned in Task 3.
5. **A finished run with no new commits on a branch an earlier partial run pushed.** Expected: no push, but the PR is still opened with the App token. Pinned in Task 3.

---

### Task 1: Installation token and App slug in `github-app.ts`

**Files:**
- Modify: `src/github-app.ts`
- Test: `test/github-app.test.ts`

**Interfaces:**
- Produces, on the object `createGitHubApp(appId, pem, fetchFn)` returns:
  - `installationToken(repo: string, permissions: Record<string, "read" | "write">): Promise<string | null>`: `null` when `GET /repos/{repo}/installation` is 404. Any other non-OK response throws `SafeError` with `HTTP <status>`. The POST body is `{ repositories: [name], permissions }`.
  - `appSlug(): Promise<string>`: `GET /app` with the JWT, returns `.slug`. A non-OK response throws `SafeError("GitHub App lookup failed: HTTP <status>")`.
  - `dispatch(repo, payload)`: unchanged behavior, now calls `installationToken(repo, { contents: "write" })` and returns `"not-installed"` on `null`.

- [ ] **Step 1: Write the failing tests** (reuse `fakeFetch`, `happy`, `pem`):

```ts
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
```

- [ ] **Step 2: Run and see them fail.** `node --import tsx --test test/github-app.test.ts`. Expected: the 5 new tests fail (`installationToken`/`appSlug` is not a function). The existing tests pass.
- [ ] **Step 3: Implement** `installationToken` and `appSlug`. Move the lookup and token code out of `dispatch` into `installationToken`, and keep the existing error texts (`GitHub installation lookup failed`, `GitHub token request failed`).
- [ ] **Step 4: Run** `node --import tsx --test test/github-app.test.ts test/worker.test.ts`. Expected: all pass, including the existing dispatch tests.
- [ ] **Step 5: Commit** `feat: installation token and app slug from the GitHub App`

### Task 2: A per-call token in `git.ts`, and the bot identity

**Files:**
- Modify: `src/git.ts`
- Test: `test/git.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `Gh = (args: string[], input?: object, token?: string) => string`. `createGh(c)` uses `token ?? c.token` for `GH_TOKEN`.
  - `RunDeps["git"]["push"](branch: string, token?: string)`: uses `token ?? c.token` in `pushCommand`.
  - `RunDeps["pr"]["create"](a, token?: string)` and `update(n, a, token?: string)`: pass the token to `gh`. (Task 3 changes the `RunDeps` types; in this task, give the implementations the optional parameter.)
  - `botIdentity(slug: string, id: number): { name: string; email: string }` returns `{ name: "<slug>[bot]", email: "<id>+<slug>[bot]@users.noreply.github.com" }`.

- [ ] **Step 1: Write the failing test.**

```ts
test("botIdentity: the App's bot name and no-reply address", () =>
  assert.deepEqual(botIdentity("factory-amy", 123456), {
    name: "factory-amy[bot]", email: "123456+factory-amy[bot]@users.noreply.github.com",
  }));
```

- [ ] **Step 2: Run** `node --import tsx --test test/git.test.ts`. Expected: FAIL, `botIdentity` is not exported.
- [ ] **Step 3: Implement** `botIdentity` and the optional `token` parameters listed above.
- [ ] **Step 4: Run** `node --import tsx --test test/git.test.ts`. Expected: PASS. (`run.ts` type errors are fixed in Task 3.)
- [ ] **Step 5: Commit** `feat: per-call GitHub token for push and PR`

### Task 3: `runTicket` uses the App token for finished runs

**Files:**
- Modify: `src/run.ts`
- Test: `test/run.test.ts`

**Interfaces:**
- Consumes: Task 2's optional `token` parameters.
- Produces, in `RunDeps`:
  - `appToken?: () => Promise<string>`. When absent, nothing changes.
  - `git.push(branch: string, token?: string): Promise<void>`
  - `pr.create(a: { branch; title; body }, token?: string): Promise<string>`, `pr.update(n, a, token?: string): Promise<string>`

Behavior:
- After `decideOutcome`, if `outcome.kind === "done"` and `deps.appToken` is set, call it once. On success, pass the token to the push (when `newCommits > 0`) and to `create`/`update`. On failure, call `deps.log("making the App token", err)`, pass no token, and remember the note.
- Exact note text: `CI on this pull request waits for approval: the GitHub App token could not be made. Check that the App has the Pull requests (Read and write) permission and that its installation accepted it.`
- The done response becomes `[summary, prUrl, ciNote].filter(Boolean).join("\n\n")`, so today's `Summary.\n\n<url>` is unchanged when there is no note.
- If the App token was used and `create` fails, leave out `PR_SETTING`.

- [ ] **Step 1: Extend the fakes in `world()`.** Add `tokens: [] as (string | undefined)[]`. `push`, `create` and `update` take the extra `token` argument and push it onto `w.tokens`. The existing assertions on `calls` stay unchanged. Add a helper:

```ts
const withApp = (t: ReturnType<typeof world>, fail = false) => {
  t.deps.appToken = async () => { t.w.calls.push("mint"); if (fail) throw new Error("secret detail"); return "ghs_app"; };
};
```

- [ ] **Step 2: Write the failing tests.**

```ts
test("App: done mints once after the agent and uses the token for push and PR", async () => {
  const t = world(); withApp(t);
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...START, "mint", `push:${BRANCH}`, "create", "state:rev", "response", "save:true"]);
  assert.deepEqual(t.w.tokens, ["ghs_app", "ghs_app"]);
  assert.equal(t.last().body, `Summary.\n\n${PR_URL}`);
});

test("App: an open PR is updated with the App token", async () => {
  const t = world(); withApp(t); t.w.pr = { number: 5, state: "OPEN" };
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.tokens, ["ghs_app", "ghs_app"]);
});

test("App: no new commits on a continued branch: no push, PR with the App token", async () => {
  const t = world(); withApp(t); Object.assign(t.w, { exists: true, newCommits: 0, ahead: 2 });
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.calls, [...START, "mint", "create", "state:rev", "response", "save:true"]);
  assert.deepEqual(t.w.tokens, ["ghs_app"]);
});

test("App: blocked, stopped and failed runs never mint and push with the default token", async () => {
  for (const setup of [
    (t: ReturnType<typeof world>) => { t.w.agent = async () => ({ status: "blocked", question: "Which one?" }); },
    (t: ReturnType<typeof world>) => { t.w.agent = async () => { throw new Error("boom"); }; },
    // Stopped just as the agent finishes done: the outcome is stopped, so no App token.
    (t: ReturnType<typeof world>) => { t.w.agent = async () => { t.w.session.stopRequestedAt = "2026-12-01T10:00:30.000Z"; return doneResult; }; },
  ]) {
    const t = world(); withApp(t); setup(t);
    await t.run();
    assert.ok(!t.calls.includes("mint"));
    assert.deepEqual(t.w.tokens, [undefined]);
  }
});

test("App: the token cannot be made: default token, PR opened, note in the response", async () => {
  const t = world(); withApp(t, true);
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.tokens, [undefined, undefined]);
  assert.ok(t.w.logs.includes("making the App token"));
  assert.equal(t.last().body, `Summary.\n\n${PR_URL}\n\nCI on this pull request waits for approval: the GitHub App token could not be made. Check that the App has the Pull requests (Read and write) permission and that its installation accepted it.`);
  assert.doesNotMatch(t.last().body, /secret/);
});

test("App: opening the PR with the App token fails: no hint about the Actions setting", async () => {
  const t = world(); withApp(t); t.w.fail.add("create");
  assert.equal(await t.run(), "failed");
  assert.ok(!t.last().body.includes(PR_SETTING));
});

test("no App: push and PR get no token", async () => {
  const t = world();
  assert.equal(await t.run(), "done");
  assert.deepEqual(t.w.tokens, [undefined, undefined]);
});
```

- [ ] **Step 3: Run** `node --import tsx --test test/run.test.ts`. Expected: the new App tests fail; "no App" may already pass.
- [ ] **Step 4: Implement** the behavior above in `src/run.ts`.
- [ ] **Step 5: Run** `npm test && npm run typecheck`. Expected: all pass, no type errors.
- [ ] **Step 6: Commit** `feat: finished runs push and open the PR with the App token`

### Task 4: Wire secrets, identity and workflows

**Files:**
- Modify: `src/secrets.ts`, `src/implement.ts`, `.github/workflows/implement.yml`, `examples/implement-ticket.yml`

**Interfaces:**
- Consumes: `createGitHubApp(...).installationToken`, `.appSlug` (Task 1), `botIdentity` and `createGh`'s token (Task 2), `RunDeps.appToken` (Task 3).

- [ ] **Step 1: `secrets.ts`.** Add `appId: take("FACTORY_APP_ID")` and `appKey: take("FACTORY_APP_PRIVATE_KEY")`.
- [ ] **Step 2: `implement.ts`.**
  - `const useApp = Boolean(secrets.appId && secrets.appKey)`. Both stay optional in the zod parse.
  - `const app = async () => createGitHubApp(secrets.appId!, secrets.appKey!)`. It's async so the PKCS#1 throw becomes a rejection.
  - Before `runTicket`, when `useApp`: in a try/catch that logs `"setting the App's git identity"` and carries on, get `slug = await (await app()).appSlug()` and `id = Number(gh(["users/" + slug + "[bot]", "--jq", ".id"]))` (with `GITHUB_TOKEN`), and throw a `SafeError` if `id` is not a positive integer. Then run `git config --global user.name` and `user.email` from `botIdentity(slug, id)` via `execFileSync("git", [...], { stdio: "pipe" })`.
  - Pass `appToken: useApp ? async () => { const t = await (await app()).installationToken(env.GITHUB_REPOSITORY, { contents: "write", pull_requests: "write" }); if (!t) throw new SafeError("GitHub App is not installed on this repository"); return t; } : undefined`.
- [ ] **Step 3: `implement.yml`.** Under `workflow_call.secrets`, add `FACTORY_APP_ID` and `FACTORY_APP_PRIVATE_KEY` with `required: false`. Add both to the implement step's `env` only, not cleanup's.
- [ ] **Step 4: `examples/implement-ticket.yml`.** Pass both secrets through.
- [ ] **Step 5: Verify.** Run `npm test && npm run typecheck && npx wrangler deploy --dry-run && actionlint`. Expected: tests and typecheck pass, the worker bundles, and actionlint only reports `job.workflow_repository` / `job.workflow_sha`.
- [ ] **Step 6: Commit** `feat: opt-in GitHub App token for the factory's PRs`

### Task 5: Docs

**Files:**
- Modify: `docs/setup.md`, `docs/superpowers/specs/2026-12-01-linear-implement-design.md`, `docs/verify-first.md`

- [ ] **Step 1: `docs/setup.md`.**
  - Both App links in step 1 add `&pull_requests=write`. Say the App now has Contents and Pull requests set to Read and write.
  - Add a note: an App created before this change must have **Pull requests: Read and write** added under its Permissions, and each installation must accept the request (on the account's Settings › Applications page). Until then, runs fall back to approval.
  - Step 6: an optional sub-step, "Let CI start by itself". It covers `gh secret set FACTORY_APP_ID`, and `openssl pkcs8 -topk8 -nocrypt -in KEY.pem | gh secret set FACTORY_APP_PRIVATE_KEY`. It points out that this means keeping the `.pem` until every repo has it (or generating a new key). Keep step 6.3, noting it's needed without these secrets.
  - "Before you rely on it": rewrite "Read the diff before you approve CI" for both cases, and add the three trade-offs from the spec's Docs section.
- [ ] **Step 2: Main spec.** At option C (line ~50), add a sentence that option A is now available as an opt-in, linked to `2026-12-02-app-token-ci-design.md`.
- [ ] **Step 3: `docs/verify-first.md`.** Add a section "App token (issue #5), not yet tested" with the two checks from the spec's Docs section.
- [ ] **Step 4: Commit** the docs together with the new spec and this plan: `docs: opt-in App token for CI on the factory's PRs`
