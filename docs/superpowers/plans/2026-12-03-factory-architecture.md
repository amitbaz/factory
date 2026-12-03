# Factory Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reshape the repository around Hopper (the Foreman), Production Lines (`src/lines/`), and uniform Stations (`src/stations/`), rename the reusable workflow and dispatch event (`run.yml` + `factory-run` + `templates/factory.yml`), and establish `GLOSSARY.md` and `ARCHITECTURE.md` with 100% behavioral parity.

**Architecture:** `src/worker.ts` remains a fast web-standards receptionist that dispatches `factory-run` to `.github/workflows/factory.yml` -> `run.yml`. Inside the `start` job, `src/foreman.ts` owns shared runtime state (`Payload`, `RunState`, Linear bindings, `cleanup`, stop-watch helpers) and `selectLine()` / `startOrder()`, routing Orders into plain TypeScript Line orchestrators (`src/lines/ship-ticket.ts` and `src/lines/ship-spec/*`) that compose isolated Station modules (`src/stations/{triage,implement,plan,merge}.ts`).

**Tech Stack:** TypeScript (Node 24 + `tsx`, ESM `.ts` imports, no build step), Node built-in test runner (`node:test` + `node:assert/strict`), Zod v4, `@ai-hero/sandcastle`, Cloudflare Workers (`wrangler`), GitHub Actions (`actionlint`).

**Spec:** `docs/superpowers/specs/2026-12-03-factory-architecture-design.md`

## Global Constraints

- Local TypeScript imports MUST include the `.ts` extension (`moduleResolution: "NodeNext"`, `allowImportingTsExtensions: true`).
- `src/secrets.ts` MUST remain the first import of `src/main.ts` and `src/cleanup.ts`.
- `src/worker.ts` and everything it imports MUST use web standards only (zero `node:` modules).
- Logs MUST print fixed step names and error class names / `SafeError` messages only—never ticket text, agent text, tokens, or response bodies.
- `src/` MUST remain persona-neutral (zero hardcoded `"Hopper"` strings); `"Hopper"` lives in `GLOSSARY.md`, `README.md`, `docs/setup.md`, and `docs/agents/issue-tracker.md`.
- `GLOSSARY.md` MUST contain domain concepts and `_Avoid_` lists only—zero file paths, framework names, or implementation details.
- Every task MUST end with `npm test` and `npm run typecheck` passing.

---

## File Structure Map

### Workflows, Templates & Config
- Modify: `package.json` — update `"test"` script to `'test/**/*.test.ts'` so nested test directories run under `npm test`.
- Rename: `.github/workflows/factory.yml` -> `.github/workflows/run.yml` — reusable engine workflow (`on: workflow_call`).
- Create: `templates/factory.yml` (replacing deleted `examples/factory.yml`) — target-repo caller workflow (`types: [factory-run]`, `uses: amitbaz/factory/.github/workflows/run.yml@main`).
- Create: `.github/workflows/factory.yml` (replacing deleted `.github/workflows/factory-ticket.yml`) — this repo's own caller workflow (`types: [factory-run]`, `uses: ./.github/workflows/run.yml`).

### Source (`src/`)
- Modify: `src/github-app.ts` — change dispatch `event_type` from `"factory-ticket"` to `"factory-run"`.
- Modify: `src/git.ts` — change wave continuation dispatch `event_type` from `"factory-ticket"` to `"factory-run"`, and import `Payload` from `./foreman.ts`.
- Create: `src/foreman.ts` — shared Foreman runtime contracts/helpers (`PR_SETTING`, `CI_NOTE`, `workflowNote`, `payloadSchema`, `Payload`, `SpecCarry`, `runStateSchema`, `RunState`, `AgentInput`, `bindLinear`, `Linear`, `GitDeps`, `PrDeps`, `ForemanDeps`, `Kit`, `sessionStopped`, `leaveInProgress`, `cleanup`), plus `LineId`, `selectLine()`, `StartResult`, and `startOrder()`.
- Create: `src/stations/triage.ts` (moved from `src/triage.ts`) — triage station + comment helpers.
- Create: `src/stations/implement.ts` (moved from `src/implement.ts`) — implement station.
- Create: `src/stations/plan.ts` (extracted from `src/spec-start.ts`) — `PLAN_BRANCH`, `PLAN_MODEL`, `PLAN_TIMEOUT_MS`, `planSchema`, `PlanResult`, `plan()`.
- Create: `src/stations/merge.ts` (extracted from `src/spec-start.ts` / `src/spec-merge.ts`) — `MERGE_MODEL`, `MERGE_TIMEOUT_MS`, `mergeSchema`, `MergeResult`, `merge()`.
- Modify: `src/prompt.ts` — update `latestBrief` / `latestProposalOrBrief` import to `./stations/triage.ts`.
- Create: `src/lines/ship-ticket.ts` (moved from `src/run.ts`, `runTicket` -> `shipTicket`) — single-ticket Ship line.
- Create: `src/lines/ship-spec/graph.ts` (moved from `src/graph.ts`) — Spec wave ready/set-aside graph.
- Create: `src/lines/ship-spec/text.ts` (moved from `src/spec-text.ts`) — Spec merge message and Linear comment markers.
- Create: `src/lines/ship-spec/finish.ts` (moved from `src/spec-finish.ts`) — Spec PR creation and closing Linear messages.
- Create: `src/lines/ship-spec/start.ts` (moved from `src/spec-start.ts`, `startRun` -> `startSpecWave`) — Spec wave start step (no single-ticket branch; uses `plan` and `merge` stations).
- Create: `src/lines/ship-spec/build.ts` (moved from `src/spec-build.ts`) — Spec wave single-ticket builder.
- Create: `src/lines/ship-spec/merge.ts` (moved from `src/spec-merge.ts`) — Spec wave merger and next-wave dispatcher (uses `merge` station).
- Modify: `src/main.ts` — wire `startOrder`, `buildTicket`, `mergeWave`, and station constants/schemas from `foreman.ts`, `lines/`, and `stations/`.
- Modify: `src/cleanup.ts` — import `bindLinear`, `cleanup`, `payloadSchema`, `runStateSchema`, `RunState` from `./foreman.ts`.
- Delete: `src/run.ts`, `src/triage.ts`, `src/implement.ts`, `src/graph.ts`, `src/spec-start.ts`, `src/spec-build.ts`, `src/spec-merge.ts`, `src/spec-finish.ts`, `src/spec-text.ts`.

### Tests (`test/`)
- Modify: `test/github-app.test.ts`, `test/git.test.ts`, `test/cleanup.test.ts`, `test/prompt.test.ts` — update event type / import paths.
- Create: `test/foreman.test.ts` — unit tests for `selectLine()`, `sessionStopped()`, `leaveInProgress()`, `workflowNote()`, `payloadSchema`, and `startOrder()` routing.
- Create: `test/stations/triage.test.ts` (moved from `test/triage.test.ts`), `test/stations/implement.test.ts` (moved from `test/implement.test.ts`), `test/stations/plan.test.ts` (new), `test/stations/merge.test.ts` (new).
- Create: `test/lines/ship-ticket.test.ts` (moved from `test/run.test.ts`).
- Create: `test/lines/ship-spec/{fakes.ts,graph.test.ts,text.test.ts,finish.test.ts,start.test.ts,build.test.ts,merge.test.ts}` (moved from `test/spec-fakes.ts`, `test/graph.test.ts`, `test/spec-*.test.ts`).
- Delete: `test/run.test.ts`, `test/triage.test.ts`, `test/implement.test.ts`, `test/graph.test.ts`, `test/spec-fakes.ts`, `test/spec-start.test.ts`, `test/spec-build.test.ts`, `test/spec-merge.test.ts`, `test/spec-finish.test.ts`, `test/spec-text.test.ts`.

### Documentation
- Create: `GLOSSARY.md` — domain glossary at repo root.
- Create: `ARCHITECTURE.md` — visual diagram, layers, and multi-file seams moved out of `CLAUDE.md`.
- Modify: `CLAUDE.md`, `README.md`, `docs/setup.md`, `docs/agents/issue-tracker.md`.

---

### Task 1: Recursive Test Runner, `factory-run` Dispatch Event, and Workflow/Template Renames

**Files:**
- Modify: `package.json`
- Modify: `src/github-app.ts:66-76`
- Modify: `src/git.ts:147-151`
- Modify: `test/github-app.test.ts:55-63`
- Modify: `test/git.test.ts:180-186`
- Rename: `.github/workflows/factory.yml` -> `.github/workflows/run.yml`
- Delete: `.github/workflows/factory-ticket.yml`, `examples/factory.yml`
- Create: `templates/factory.yml`, `.github/workflows/factory.yml`

**Interfaces:**
- Consumes: existing `createGitHubApp().dispatch(repo, payload)` and `createGit().dispatch(payload)`
- Produces: `event_type: "factory-run"` on all `repository_dispatch` calls; `.github/workflows/run.yml`, `.github/workflows/factory.yml`, `templates/factory.yml`; recursive `npm test` glob `'test/**/*.test.ts'`

- [ ] **Step 1: Enable recursive test discovery in `package.json` and update dispatch assertions to `"factory-run"`**

In `package.json`, update `"scripts.test"` so Node's test runner discovers nested test files:

```json
  "scripts": {
    "test": "node --import tsx --test 'test/**/*.test.ts'",
    "typecheck": "tsc --noEmit"
  },
```

In `test/github-app.test.ts` (around line 60), change `"factory-ticket"` to `"factory-run"`:

```ts
  assert.deepEqual(JSON.parse(String(reqs[2].init.body)), { event_type: "factory-run", client_payload: payload });
```

In `test/git.test.ts` (around line 184), change `"factory-ticket"` to `"factory-run"`:

```ts
  assert.deepEqual(seen, [["--method", "POST", "repos/acme/app/dispatches"], { event_type: "factory-run", client_payload: p }]);
```

- [ ] **Step 2: Run tests to verify those two assertions fail**

Run: `npm test`
Expected: FAIL in `test/github-app.test.ts` and `test/git.test.ts` (`'factory-ticket'` !== `'factory-run'`).

- [ ] **Step 3: Update `src/github-app.ts`, `src/git.ts`, and rename workflows/templates**

In `src/github-app.ts`, update `dispatch`:

```ts
      const res = await call(`${API}/repos/${repo}/dispatches`, token, {
        method: "POST",
        body: JSON.stringify({ event_type: "factory-run", client_payload: payload }),
      });
```

In `src/git.ts`, update `dispatch`:

```ts
    async dispatch(payload: Payload) {
      gh(["--method", "POST", `repos/${c.repo}/dispatches`], { event_type: "factory-run", client_payload: payload });
    },
```

Move `.github/workflows/factory.yml` to `.github/workflows/run.yml` and remove `.github/workflows/factory-ticket.yml` and `examples/factory.yml`:

```bash
git mv .github/workflows/factory.yml .github/workflows/run.yml
git rm .github/workflows/factory-ticket.yml examples/factory.yml
```

Create `templates/factory.yml`:

```yaml
name: Factory
on:
  repository_dispatch:
    types: [factory-run]
permissions:
  contents: write
  pull-requests: write
jobs:
  factory:
    uses: amitbaz/factory/.github/workflows/run.yml@main
    secrets:
      LINEAR_CLIENT_ID: ${{ secrets.LINEAR_CLIENT_ID }}
      LINEAR_CLIENT_SECRET: ${{ secrets.LINEAR_CLIENT_SECRET }}
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
      FACTORY_APP_ID: ${{ secrets.FACTORY_APP_ID }}
      FACTORY_APP_PRIVATE_KEY: ${{ secrets.FACTORY_APP_PRIVATE_KEY }}
```

Create `.github/workflows/factory.yml` (this repository's own caller, matching `templates/factory.yml` except calling local `./.github/workflows/run.yml` so forks run their own workflow):

```yaml
# This repository's copy of templates/factory.yml, so the factory works on itself.
# The local path keeps a fork on its own code.
name: Factory
on:
  repository_dispatch:
    types: [factory-run]
permissions:
  contents: write
  pull-requests: write
jobs:
  factory:
    uses: ./.github/workflows/run.yml
    secrets:
      LINEAR_CLIENT_ID: ${{ secrets.LINEAR_CLIENT_ID }}
      LINEAR_CLIENT_SECRET: ${{ secrets.LINEAR_CLIENT_SECRET }}
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
      FACTORY_APP_ID: ${{ secrets.FACTORY_APP_ID }}
      FACTORY_APP_PRIVATE_KEY: ${{ secrets.FACTORY_APP_PRIVATE_KEY }}
```

- [ ] **Step 4: Run tests, typecheck, worker dry-run, and `actionlint`**

Run:
```bash
npm test && npm run typecheck && npx wrangler deploy --dry-run && actionlint
```
Expected: `npm test`, `npm run typecheck`, and `npx wrangler deploy --dry-run` PASS; `actionlint` reports at most the known `job.workflow_repository` / `job.workflow_sha` and `concurrency.queue` notices on `.github/workflows/run.yml` (and zero errors on `.github/workflows/factory.yml`).

- [ ] **Step 5: Commit**

```bash
git add package.json src/github-app.ts src/git.ts test/github-app.test.ts test/git.test.ts .github/workflows/ templates/factory.yml
git commit -m "refactor: rename dispatch to factory-run and split run.yml from templates/factory.yml"
```

---

### Task 2: Extract Foreman Shared Runtime, `cleanup()`, and `selectLine()` (`src/foreman.ts`)

**Files:**
- Create: `src/foreman.ts`
- Create: `test/foreman.test.ts`
- Modify: `src/cleanup.ts`
- Modify: `src/git.ts:5`
- Modify: `src/run.ts` (re-export from `./foreman.ts` until `src/run.ts` is removed in Task 4)
- Modify: `test/cleanup.test.ts`

**Interfaces:**
- Consumes: `./agent-session.ts`, `./github-app.ts`, `./linear.ts`, `./outcome.ts`
- Produces in `src/foreman.ts`:
  - Constants: `PR_SETTING`, `CI_NOTE`
  - Schemas & Types: `payloadSchema`, `Payload`, `SpecCarry`, `runStateSchema`, `RunState`, `AgentInput`, `Linear`, `Kit`, `LineId` (`"ship-ticket" | "ship-spec"`)
  - Functions: `bindLinear(gql: Gql)`, `workflowNote(git, branch, log)`, `sessionStopped(s, requestedAt)`, `leaveInProgress(linear, state, to)`, `cleanup(state, payload, deps)`, `selectLine(input: { isSpecContinuation: boolean; hasOpenChildren: boolean }): LineId`

- [ ] **Step 1: Write failing tests in `test/foreman.test.ts` and update `test/cleanup.test.ts` import**

Create `test/foreman.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  leaveInProgress, payloadSchema, selectLine, sessionStopped, workflowNote,
} from "../src/foreman.ts";

const UUID1 = "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a01";
const UUID2 = "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02";

test("selectLine: Tier 1 routes spec continuations and open sub-issues to ship-spec, else ship-ticket", () => {
  assert.equal(selectLine({ isSpecContinuation: false, hasOpenChildren: false }), "ship-ticket");
  assert.equal(selectLine({ isSpecContinuation: false, hasOpenChildren: true }), "ship-spec");
  assert.equal(selectLine({ isSpecContinuation: true, hasOpenChildren: false }), "ship-spec");
  assert.equal(selectLine({ isSpecContinuation: true, hasOpenChildren: true }), "ship-spec");
});

test("payloadSchema: validates base fields and optional UUID-only spec carry", () => {
  const base = { issueId: UUID1, issueIdentifier: "ENG-1", sessionId: UUID2, requestedAt: "2026-12-01T10:00:00.000Z" };
  assert.equal(payloadSchema.safeParse(base).success, true);
  assert.equal(payloadSchema.safeParse({ ...base, spec: { priorStateId: UUID1, setAside: [UUID2] } }).success, true);
  assert.equal(payloadSchema.safeParse({ ...base, spec: { priorStateId: "todo", setAside: [] } }).success, false);
});

test("sessionStopped: only stops or dismissals strictly after requestedAt count", () => {
  const req = "2026-12-01T10:00:00.000Z";
  assert.equal(sessionStopped({ stopRequestedAt: null, dismissedAt: null }, req), false);
  assert.equal(sessionStopped({ stopRequestedAt: "2026-12-01T09:59:59.000Z", dismissedAt: null }, req), false);
  assert.equal(sessionStopped({ stopRequestedAt: req, dismissedAt: null }, req), false);
  assert.equal(sessionStopped({ stopRequestedAt: "2026-12-01T10:00:01.000Z", dismissedAt: null }, req), true);
  assert.equal(sessionStopped({ stopRequestedAt: null, dismissedAt: "2026-12-01T10:00:01.000Z" }, req), true);
});

test("leaveInProgress: moves ticket only when still in inProgressStateId", async () => {
  const moves: string[] = [];
  const linear = {
    getTicket: async () => ({ state: { id: "prog" } }) as never,
    setState: async (_id: string, to: string) => { moves.push(to); },
  };
  await leaveInProgress(linear, { issueId: "i1", inProgressStateId: null }, "todo");
  assert.deepEqual(moves, []);
  await leaveInProgress(linear, { issueId: "i1", inProgressStateId: "other" }, "todo");
  assert.deepEqual(moves, []);
  await leaveInProgress(linear, { issueId: "i1", inProgressStateId: "prog" }, "todo");
  assert.deepEqual(moves, ["todo"]);
});

test("workflowNote: formats fenced diff, escapes backticks, and caps oversized patches", async () => {
  assert.equal(await workflowNote({ workflowPatch: async () => null }, "b", () => {}), "");
  const note = await workflowNote({ workflowPatch: async () => "```ts\n+x\n" }, "b", () => {});
  assert.match(note, /````diff\n```ts\n\+x\n\n````$/);
  const huge = await workflowNote({ workflowPatch: async () => "x".repeat(30_001) }, "b", () => {});
  assert.match(huge, /The patch is too large to show here/);
});
```

In `test/cleanup.test.ts` line 3, update the import to `../src/foreman.ts`:

```ts
import { cleanup, type RunState } from "../src/foreman.ts";
```

- [ ] **Step 2: Run test to verify failure**

Run: `node --import tsx --test test/foreman.test.ts test/cleanup.test.ts`
Expected: FAIL (`Cannot find module '../src/foreman.ts'`).

- [ ] **Step 3: Create `src/foreman.ts` and update `src/cleanup.ts`, `src/git.ts`, and `src/run.ts`**

Create `src/foreman.ts`:

```ts
import { z } from "zod";
import { addLink, getSession, postActivity } from "./agent-session.ts";
import type { DispatchPayload } from "./github-app.ts";
import {
  addEyes, appUserId, clearDelegate, getChildren, getComment, getTicket,
  leftStartedAfter, postComment, removeLabel, setState, type Gql,
} from "./linear.ts";
import type { chooseBranch } from "./outcome.ts";

export const PR_SETTING = "If this is the first run, check that Settings › Actions › General › Allow GitHub Actions to create and approve pull requests is on.";
export const CI_NOTE = "CI on this pull request waits for approval: the GitHub App token could not be made. Check the repository's FACTORY_APP_ID and FACTORY_APP_PRIVATE_KEY secrets, and that the App has the Pull requests (Read and write) permission, accepted on its installation. The run's log shows which failed.";

const WORKFLOW_NOTE = "They change files in .github/workflows, which I am not allowed to push: a ticket must not be able to change what runs with the repository's secrets. Apply this patch by hand, or reply asking me to do it without changing those files.";
const PATCH_LIMIT = 30_000;

// After a failed push: why, when the cause is a workflow file, with the patch for a person to apply.
export async function workflowNote(
  git: { workflowPatch(branch: string): Promise<string | null> },
  branch: string,
  log: (step: string, err?: unknown) => void,
) {
  let patch: string | null;
  try { patch = await git.workflowPatch(branch); } catch (err) { log("reading the commits", err); return ""; }
  if (patch === null) return "";
  if (patch.length > PATCH_LIMIT) return WORKFLOW_NOTE.replace("Apply this patch by hand", "The patch is too large to show here; make the change by hand");
  const fence = "`".repeat(Math.max(3, ...[...patch.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${WORKFLOW_NOTE}\n\n${fence}diff\n${patch}\n${fence}`;
}

export const payloadSchema = z.object({
  issueId: z.uuid(),
  issueIdentifier: z.string(),
  sessionId: z.uuid(),
  requestedAt: z.iso.datetime({ offset: true }),
  // A spec run's next wave: the spec's state before the run, and the tickets it set aside.
  // Ids only: this payload is a job output and a dispatch.
  spec: z.object({ priorStateId: z.uuid(), setAside: z.array(z.uuid()) }).optional(),
});
export type Payload = z.infer<typeof payloadSchema>;
export type SpecCarry = { priorStateId: string; setAside: string[] };

export const runStateSchema = z.object({
  issueId: z.string(),
  sessionId: z.string(),
  todoStateId: z.string(),
  inProgressStateId: z.string().nullable(),
  reported: z.boolean(),
  // A spec builder's ticket: the spec's session hears from the merge job, not from cleanup.
  quiet: z.boolean().optional(),
});
export type RunState = z.infer<typeof runStateSchema>;

export type AgentInput = { branch: string; prompt: string; setup: string; signal: AbortSignal };

export const bindLinear = (gql: Gql) => ({
  appUserId: () => appUserId(gql),
  getTicket: (issueId: string) => getTicket(gql, issueId),
  getChildren: (issueId: string) => getChildren(gql, issueId),
  getComment: (id: string) => getComment(gql, id),
  getSession: (sessionId: string) => getSession(gql, sessionId),
  leftStartedAfter: (issueId: string, since: string) => leftStartedAfter(gql, issueId, since),
  setState: (issueId: string, stateId: string) => setState(gql, issueId, stateId),
  clearDelegate: (issueId: string) => clearDelegate(gql, issueId),
  addEyes: (issueId: string) => addEyes(gql, issueId),
  postComment: (issueId: string, body: string) => postComment(gql, issueId, body),
  removeLabel: (issueId: string, labelId: string) => removeLabel(gql, issueId, labelId),
  addLink: (sessionId: string, label: string, url: string) => addLink(gql, sessionId, label, url),
  postActivity: (sessionId: string, a: Parameters<typeof postActivity>[2]) => postActivity(gql, sessionId, a),
});
export type Linear = ReturnType<typeof bindLinear>;

export type GitDeps = {
  lookBranch: Parameters<typeof chooseBranch>[1];
  exists(branch: string): boolean;
  head(branch: string): Promise<string>;
  prepareBranch(choice: ReturnType<typeof chooseBranch>, base?: string): Promise<string>;
  countCommits(start: string | null, branch: string): Promise<number>;
  push(branch: string, token?: string): Promise<void>;
  workflowPatch(branch: string): Promise<string | null>;
  track(branch: string): Promise<void>;
  merge(into: string, from: string, message: string): Promise<boolean>;
  trailers(branch: string): Promise<string[]>;
  contains(branch: string, ref: string): Promise<boolean>;
  deleteRemote(branch: string, token?: string): Promise<void>;
  dispatch(payload: Payload): Promise<void>;
};

export type PrDeps = {
  create(a: { branch: string; title: string; body: string }, token?: string): Promise<string>;
  update(n: number, a: { title: string; body: string }, token?: string): Promise<string>;
};

// What the run hands each station: who the app is, the session so far, and its agent watch,
// which enforces the station's time limit and stops the agent when the person stops the run.
export type Kit = {
  me: string;
  messages: Awaited<ReturnType<Linear["getSession"]>>["messages"];
  watch<T>(branch: string, prompt: string, limitMs: number, agent: (a: AgentInput) => Promise<T>): Promise<T>;
  log: (step: string, err?: unknown) => void;
};

// Sessions are reused, so a stop or dismissal from before the request belongs to an earlier run.
export function sessionStopped(
  s: Pick<Awaited<ReturnType<Linear["getSession"]>>, "stopRequestedAt" | "dismissedAt">,
  requestedAt: string,
) {
  const after = (at: string | null) => at !== null && Date.parse(at) > Date.parse(requestedAt);
  return after(s.dismissedAt) || after(s.stopRequestedAt);
}

// Moves the ticket only if it is still where the run put it, so a person's move stands.
export async function leaveInProgress(
  linear: Pick<Linear, "getTicket" | "setState">,
  state: Pick<RunState, "issueId" | "inProgressStateId">,
  to: string,
) {
  if (!state.inProgressStateId) return;
  const { state: current } = await linear.getTicket(state.issueId);
  if (current.id === state.inProgressStateId) await linear.setState(state.issueId, to);
}

// Runs after a failed or cancelled job, in case the active Line could not report.
export async function cleanup(
  state: RunState | null,
  payload: DispatchPayload,
  deps: { linear: Pick<Linear, "getTicket" | "setState" | "postActivity">; runUrl: string },
): Promise<void> {
  if (state?.reported) return;
  if (state?.quiet) return leaveInProgress(deps.linear, state, state.todoStateId);
  try {
    if (state) await leaveInProgress(deps.linear, state, state.todoStateId);
  } finally {
    await deps.linear.postActivity(payload.sessionId, {
      type: "error",
      body: `The run ended before it could report a result.\n\nRun: ${deps.runUrl}\n\nReply to try again.`,
    });
  }
}

export type LineId = "ship-ticket" | "ship-spec";

// Three-tier Line routing seam:
// Tier 1 (structure & continuation, 0s): spec continuations and issues with open sub-issues -> ship-spec.
// Tier 2 (explicit Line labels, 0s) and Tier 3 (intent classification) plug in here as new Lines arrive.
export function selectLine(input: { isSpecContinuation: boolean; hasOpenChildren: boolean }): LineId {
  if (input.isSpecContinuation || input.hasOpenChildren) return "ship-spec";
  return "ship-ticket";
}
```

Update `src/cleanup.ts` line 6 to import from `./foreman.ts`:

```ts
import { bindLinear, cleanup, payloadSchema, runStateSchema, type RunState } from "./foreman.ts";
```

Update `src/git.ts` line 5 (`import type { Payload } from "./run.ts"` -> `"./foreman.ts"`):

```ts
import type { Payload } from "./foreman.ts";
```

In `src/run.ts`, replace the duplicate definitions of `PR_SETTING`, `CI_NOTE`, `workflowNote`, `payloadSchema`, `Payload`, `SpecCarry`, `runStateSchema`, `RunState`, `AgentInput`, `bindLinear`, `Linear`, `Kit`, `sessionStopped`, `leaveInProgress`, and `cleanup` with imports and re-exports from `./foreman.ts` (using `GitDeps` and `PrDeps` on `RunDeps`), leaving `runTicket` intact until Task 4 moves it.

- [ ] **Step 4: Run full test suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS (all existing tests + 5 new `foreman.test.ts` tests pass).

- [ ] **Step 5: Commit**

```bash
git add src/foreman.ts src/cleanup.ts src/git.ts src/run.ts test/foreman.test.ts test/cleanup.test.ts
git commit -m "refactor: extract Foreman runtime, cleanup, and selectLine into src/foreman.ts"
```

---

### Task 3: Extract Uniform Stations (`src/stations/{triage,implement,plan,merge}.ts`)

**Files:**
- Move: `src/triage.ts` -> `src/stations/triage.ts`, `test/triage.test.ts` -> `test/stations/triage.test.ts`
- Move: `src/implement.ts` -> `src/stations/implement.ts`, `test/implement.test.ts` -> `test/stations/implement.test.ts`
- Create: `src/stations/plan.ts`, `test/stations/plan.test.ts`
- Create: `src/stations/merge.ts`, `test/stations/merge.test.ts`
- Modify: `src/prompt.ts`, `src/main.ts`, `src/run.ts`, `src/spec-start.ts`, `src/spec-build.ts`, `src/spec-merge.ts`, `test/run.test.ts`, `test/prompt.test.ts`, `test/spec-fakes.ts`

**Interfaces:**
- Consumes: `AgentInput`, `GitDeps`, `Kit`, `Linear` from `../foreman.ts`; `buildPrompt`, `buildPlanPrompt`, `buildMergePrompt`, `MergeItem`, `PromptExtra` from `../prompt.ts`
- Produces:
  - `src/stations/triage.ts`: `TRIAGE_BRANCH`, `TRIAGE_MODEL`, `TRIAGE_TIMEOUT_MS`, `TRIAGE_DISCLAIMER`, `triageSchema`, `TriageResult`, `triageComment`, `triage`, `isTriagedReady`, `latestBrief`, `latestProposalOrBrief`
  - `src/stations/implement.ts`: `IMPLEMENT_MODEL`, `IMPLEMENT_TIMEOUT_MS`, `Work`, `implement`
  - `src/stations/plan.ts`: `PLAN_BRANCH`, `PLAN_MODEL`, `PLAN_TIMEOUT_MS`, `planSchema`, `PlanResult`, `plan`
  - `src/stations/merge.ts`: `MERGE_MODEL`, `MERGE_TIMEOUT_MS`, `mergeSchema`, `MergeResult`, `merge`

- [ ] **Step 1: Write failing unit tests for extracted `plan` and `merge` stations (`test/stations/plan.test.ts` and `test/stations/merge.test.ts`)**

Create `test/stations/plan.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAN_BRANCH, PLAN_TIMEOUT_MS, plan } from "../../src/stations/plan.ts";
import { TRIAGE_DISCLAIMER } from "../../src/stations/triage.ts";
import type { Child, Ticket } from "../../src/linear.ts";

const state = { id: "todo", name: "Todo", type: "unstarted", position: 1 };
const makeTicket = (n: number, comments: Ticket["comments"] = [], labels: Ticket["labels"] = []): Ticket => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  identifier: `SPEC-${n}`,
  title: `Ticket ${n}`,
  description: `Body ${n}`,
  url: "u",
  branchName: `amy/spec-${n}`,
  delegateId: null,
  parent: null,
  blockers: [],
  state,
  teamStates: [state],
  labels,
  comments,
});
const makeChild = (t: Ticket, sortOrder: number): Child => ({
  id: t.id, identifier: t.identifier, title: t.title, branchName: t.branchName,
  state: t.state, teamStates: t.teamStates, sortOrder, blockers: [],
});

test("plan station: prepares throwaway branch from specBranch, filters held-back tickets, and keeps at least one", async () => {
  const spec = makeTicket(1);
  const t2 = makeTicket(2, [{ author: "f", authorId: "me", body: `${TRIAGE_DISCLAIMER}\n\n## Agent Brief\nReady.`, createdAt: "2026-12-01T00:00:00Z" }]);
  const t3 = makeTicket(3);
  const children = [makeChild(t2, 0), makeChild(t3, 1)];

  const prepared: { branch: string; base?: string }[] = [];
  const logs: string[] = [];
  let watchedPrompt = "";
  let watchedTimeout = 0;

  const res = await plan(
    spec,
    children,
    [t2, t3],
    {
      me: "me",
      log: (s) => logs.push(s),
      watch: async (branch, prompt, limitMs, agent) => {
        assert.equal(branch, PLAN_BRANCH);
        watchedPrompt = prompt;
        watchedTimeout = limitMs;
        return agent({ branch, prompt, setup: "s", signal: new AbortController().signal });
      },
    },
    {
      git: { prepareBranch: async (c, base) => { prepared.push({ branch: c.branch, base }); return "sha"; } },
      runPlan: async () => ({ notes: "Share FooType.", holdBack: [{ identifier: "SPEC-3", reason: "touches same file" }] }),
    },
    "amy/spec-1",
  );

  assert.deepEqual(prepared, [{ branch: PLAN_BRANCH, base: "amy/spec-1" }]);
  assert.deepEqual(logs, ["running the planner"]);
  assert.equal(watchedTimeout, PLAN_TIMEOUT_MS);
  assert.ok(watchedPrompt.includes("--- SPEC-2\n") && watchedPrompt.includes("--- SPEC-3 (not triaged yet)\n"));
  assert.deepEqual(res.wave.map((c) => c.identifier), ["SPEC-2"]);
  assert.equal(res.notes, "Share FooType.");

  // Holding back every ticket keeps the first candidate so the wave still makes progress.
  const allHeld = await plan(
    spec,
    children,
    [t2, t3],
    { me: "me", log: () => {}, watch: async (b, p, _l, agent) => agent({ branch: b, prompt: p, setup: "s", signal: new AbortController().signal }) },
    {
      git: { prepareBranch: async () => "sha" },
      runPlan: async () => ({
        notes: "Hold all.",
        holdBack: [{ identifier: "SPEC-2", reason: "a" }, { identifier: "SPEC-3", reason: "b" }],
      }),
    },
    "amy/spec-1",
  );
  assert.deepEqual(allHeld.wave.map((c) => c.identifier), ["SPEC-2"]);
});
```

Create `test/stations/merge.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { MERGE_TIMEOUT_MS, merge } from "../../src/stations/merge.ts";

test("merge station: builds safe merge prompt, runs on target branch, and validates output", async () => {
  const logs: string[] = [];
  let seenBranch = "";
  let seenPrompt = "";
  let seenTimeout = 0;

  const res = await merge(
    [
      { branch: "amy/spec-2", identifier: "SPEC-2", id: "5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02" },
    ],
    "amy/spec-1",
    {
      log: (s) => logs.push(s),
      watch: async (branch, prompt, limitMs, agent) => {
        seenBranch = branch;
        seenPrompt = prompt;
        seenTimeout = limitMs;
        return agent({ branch, prompt, setup: "s", signal: new AbortController().signal });
      },
    },
    { runMerge: async () => ({ unmergedReason: "Conflict in router.ts" }) },
  );

  assert.deepEqual(logs, ["running the merger"]);
  assert.equal(seenBranch, "amy/spec-1");
  assert.equal(seenTimeout, MERGE_TIMEOUT_MS);
  assert.ok(seenPrompt.includes('git merge --no-ff -m "Merge SPEC-2" -m "Factory-Ticket: 5f0c7a52-6f0e-4c6e-9b8b-0d7f0b8f1a02" amy/spec-2'));
  assert.deepEqual(res, { unmergedReason: "Conflict in router.ts" });
});
```

- [ ] **Step 2: Run the two new station test files to verify they fail**

Run: `node --import tsx --test test/stations/plan.test.ts test/stations/merge.test.ts`
Expected: FAIL (`Cannot find module '../../src/stations/plan.ts'`).

- [ ] **Step 3: Move `triage.ts` and `implement.ts` into `src/stations/`, create `src/stations/plan.ts` and `src/stations/merge.ts`, move station tests, and update callers**

Move existing station files and tests:

```bash
mkdir -p src/stations test/stations
git mv src/triage.ts src/stations/triage.ts
git mv src/implement.ts src/stations/implement.ts
git mv test/triage.test.ts test/stations/triage.test.ts
git mv test/implement.test.ts test/stations/implement.test.ts
```

Update relative imports in `src/stations/triage.ts`:

```ts
import { z } from "zod";
import { designLabelId, hasDesignLabel } from "../conditions.ts";
import type { AgentInput, GitDeps, Kit, Linear } from "../foreman.ts";
import type { Ticket } from "../linear.ts";
import { type Outcome, WONTFIX_WHY, type WontfixWhy } from "../outcome.ts";
import { buildPrompt, type PromptExtra } from "../prompt.ts";
```

And update `triage()`'s `deps` parameter type in `src/stations/triage.ts`:

```ts
export async function triage(
  ticket: Ticket, kit: Kit,
  deps: { git: Pick<GitDeps, "prepareBranch">; linear: Pick<Linear, "postComment" | "removeLabel" | "getTicket">; runTriage(a: AgentInput): Promise<TriageResult> },
  opts: { base?: string; extra?: PromptExtra } = {},
): Promise<Ticket | Outcome> {
```

Update relative imports and `deps` parameter type in `src/stations/implement.ts`:

```ts
import type { z } from "zod";
import type { AgentInput, GitDeps, Kit } from "../foreman.ts";
import type { Ticket } from "../linear.ts";
import { chooseBranch, type resultSchema } from "../outcome.ts";
import { buildPrompt, type PromptExtra } from "../prompt.ts";
```

```ts
export async function implement(
  ticket: Ticket, kit: Kit,
  deps: { git: Pick<GitDeps, "lookBranch" | "exists" | "prepareBranch" | "merge" | "head" | "track" | "countCommits">; runImplement(a: AgentInput): Promise<z.infer<typeof resultSchema>> },
  isStopped: () => Promise<boolean>,
  opts: { base?: string; extra?: PromptExtra } = {},
): Promise<Work> {
```

Create `src/stations/plan.ts`:

```ts
import { z } from "zod";
import { hasDesignLabel } from "../conditions.ts";
import type { AgentInput, GitDeps, Kit } from "../foreman.ts";
import type { Child, Ticket } from "../linear.ts";
import { buildPlanPrompt } from "../prompt.ts";
import { isTriagedReady } from "./triage.ts";

export const PLAN_BRANCH = "factory-plan";
export const PLAN_MODEL = "claude-sonnet-5-5";
export const PLAN_TIMEOUT_MS = 30 * 60_000;

export const planSchema = z.object({
  notes: z.string().min(1),
  holdBack: z.array(z.object({ identifier: z.string(), reason: z.string() })),
});
export type PlanResult = z.infer<typeof planSchema>;

export async function plan(
  spec: Ticket,
  wave: Child[],
  tickets: Ticket[],
  kit: Pick<Kit, "me" | "log" | "watch">,
  deps: { git: Pick<GitDeps, "prepareBranch">; runPlan(a: AgentInput): Promise<PlanResult> },
  specBranch: string,
): Promise<{ wave: Child[]; notes: string }> {
  await deps.git.prepareBranch({ branch: PLAN_BRANCH, continueFrom: false, openPr: null }, specBranch);
  kit.log("running the planner");
  const out = planSchema.parse(await kit.watch(
    PLAN_BRANCH,
    buildPlanPrompt(spec, tickets.map((ticket) => ({
      ticket,
      triaged: isTriagedReady(ticket.comments, kit.me) && !hasDesignLabel(ticket.labels),
    })), kit.me),
    PLAN_TIMEOUT_MS,
    deps.runPlan,
  ));
  const held = new Set(out.holdBack.map((h) => h.identifier));
  const kept = wave.filter((c) => !held.has(c.identifier));
  return { wave: kept.length === 0 ? [wave[0]] : kept, notes: out.notes };
}
```

Create `src/stations/merge.ts`:

```ts
import { z } from "zod";
import type { AgentInput, Kit } from "../foreman.ts";
import { buildMergePrompt, type MergeItem } from "../prompt.ts";

export const MERGE_MODEL = "claude-opus-5-5";
export const MERGE_TIMEOUT_MS = 60 * 60_000;

export const mergeSchema = z.object({ unmergedReason: z.string() });
export type MergeResult = z.infer<typeof mergeSchema>;

export async function merge(
  items: MergeItem[],
  into: string,
  kit: Pick<Kit, "log" | "watch">,
  deps: { runMerge(a: AgentInput): Promise<MergeResult> },
): Promise<MergeResult> {
  kit.log("running the merger");
  const out = await kit.watch(into, buildMergePrompt(items, into), MERGE_TIMEOUT_MS, deps.runMerge);
  return mergeSchema.parse(out);
}
```

Update imports in:
- `src/prompt.ts`: `import { latestBrief, latestProposalOrBrief } from "./stations/triage.ts";`
- `src/main.ts`: import `IMPLEMENT_MODEL, IMPLEMENT_TIMEOUT_MS` from `./stations/implement.ts`, `TRIAGE_MODEL, TRIAGE_TIMEOUT_MS, triageSchema` from `./stations/triage.ts`, `PLAN_MODEL, PLAN_TIMEOUT_MS, planSchema` from `./stations/plan.ts`, and `MERGE_MODEL, MERGE_TIMEOUT_MS, mergeSchema` from `./stations/merge.ts`.
- `src/run.ts`: import `implement, type Work` from `./stations/implement.ts` and `isTriagedReady, triage, type TriageResult` from `./stations/triage.ts`.
- `src/spec-start.ts`: replace inline `planSchema` / `mergeSchema` / constants and raw `watch.watch` planner/merger blocks with calls to `plan()` from `./stations/plan.ts` and `merge()` from `./stations/merge.ts`, and import `isTriagedReady` from `./stations/triage.ts`.
- `src/spec-build.ts`: import `implement, type Work` from `./stations/implement.ts` and `isTriagedReady, triage` from `./stations/triage.ts`.
- `src/spec-merge.ts`: replace raw `watch.watch` merger block with `merge()` from `./stations/merge.ts`.
- `test/stations/triage.test.ts` and `test/stations/implement.test.ts`: update `../src/` imports to `../../src/` (`../../src/stations/triage.ts`, `../../src/stations/implement.ts`, `../../src/linear.ts`, `../../src/foreman.ts`).
- `test/run.test.ts`, `test/prompt.test.ts`, `test/spec-fakes.ts`: update `../src/triage.ts` -> `../src/stations/triage.ts`.

- [ ] **Step 4: Run full test suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS (all existing suites + new `plan.test.ts` and `merge.test.ts` pass).

- [ ] **Step 5: Commit**

```bash
git add src/ test/
git commit -m "refactor: unify triage, implement, plan, and merge under src/stations/"
```

---

### Task 4: Move Production Lines (`src/lines/`) and Wire `startOrder()` in `src/foreman.ts`

**Files:**
- Create: `src/lines/ship-ticket.ts` (moved from `src/run.ts`, `runTicket` -> `shipTicket`, `RunDeps` -> `ShipTicketDeps`)
- Move & Update:
  - `src/graph.ts` -> `src/lines/ship-spec/graph.ts`
  - `src/spec-text.ts` -> `src/lines/ship-spec/text.ts`
  - `src/spec-finish.ts` -> `src/lines/ship-spec/finish.ts`
  - `src/spec-start.ts` -> `src/lines/ship-spec/start.ts` (`startRun` -> `startSpecWave`, spec-only)
  - `src/spec-build.ts` -> `src/lines/ship-spec/build.ts`
  - `src/spec-merge.ts` -> `src/lines/ship-spec/merge.ts`
- Delete: `src/run.ts`
- Modify: `src/foreman.ts` — add `ForemanDeps`, `StartResult`, and `startOrder(payload, deps)`
- Modify: `src/main.ts` — call `startOrder` from `./foreman.ts`, `buildTicket` from `./lines/ship-spec/build.ts`, `mergeWave, readOutcomes` from `./lines/ship-spec/merge.ts`
- Move & Update Tests:
  - `test/run.test.ts` -> `test/lines/ship-ticket.test.ts`
  - `test/graph.test.ts` -> `test/lines/ship-spec/graph.test.ts`
  - `test/spec-text.test.ts` -> `test/lines/ship-spec/text.test.ts`
  - `test/spec-finish.test.ts` -> `test/lines/ship-spec/finish.test.ts`
  - `test/spec-start.test.ts` -> `test/lines/ship-spec/start.test.ts`
  - `test/spec-build.test.ts` -> `test/lines/ship-spec/build.test.ts`
  - `test/spec-merge.test.ts` -> `test/lines/ship-spec/merge.test.ts`
  - `test/spec-fakes.ts` -> `test/lines/ship-spec/fakes.ts`
  - Modify: `test/foreman.test.ts`, `test/git.test.ts`

**Interfaces:**
- Produces:
  - `src/lines/ship-ticket.ts`: `ShipTicketDeps`, `ShipTicketResult`, `shipTicket(payload: DispatchPayload, deps: ShipTicketDeps): Promise<ShipTicketResult>`
  - `src/lines/ship-spec/start.ts`: `WaveEntry`, `SpecWaveResult` (`{ mode: "wave"; wave: WaveEntry[]; spec: SpecCarry } | { mode: "ended"; result: "done" | "stuck" | "stopped" | "failed" | "skipped" }`), `ShipSpecDeps`, `oursOf`, `startSpecWave(payload: Payload, deps: ShipSpecDeps, preloadedChildren?: Child[]): Promise<SpecWaveResult>`
  - `src/foreman.ts`: `ForemanDeps` (= `ShipSpecDeps`), `StartResult` (`{ mode: "ticket"; result: ShipTicketResult } | SpecWaveResult`), `startOrder(payload: Payload, deps: ForemanDeps): Promise<StartResult>`

- [ ] **Step 1: Add failing `startOrder()` routing tests to `test/foreman.test.ts`**

Append `startOrder` tests to `test/foreman.test.ts` verifying:
1. Single ticket with no open sub-issues calls `getChildren` once, selects `"ship-ticket"`, and returns `{ mode: "ticket", result: "done" }`.
2. Fresh Spec with open sub-issues calls `getChildren` once (reused by `startSpecWave`, not fetched twice) and returns `{ mode: "wave", ... }`.
3. Wave continuation (`payload.spec` set) skips `startOrder`'s `getChildren` pre-check and goes straight to `startSpecWave`.

Add `startOrder` import and routing tests to `test/foreman.test.ts`:

```ts
import {
  leaveInProgress, payloadSchema, selectLine, sessionStopped, startOrder, workflowNote,
} from "../src/foreman.ts";
import { DONE, IN_PROGRESS, SPEC_BRANCH, SPEC_ID, payload as specPayload, specWorld } from "./lines/ship-spec/fakes.ts";
```

```ts
test("startOrder: routes single ticket to ship-ticket, fresh spec to ship-spec reusing children, and continuation directly to ship-spec", async () => {
  // 1. Single ticket (all children Done) -> mode: "ticket"
  const single = specWorld();
  for (const id of single.w.children) single.w.tickets[id].state = DONE;
  let reads = 0;
  const origGetChildren = single.deps.linear.getChildren;
  single.deps.linear.getChildren = async (id) => { reads++; return origGetChildren(id); };
  assert.deepEqual(await startOrder(specPayload, single.deps), { mode: "ticket", result: "done" });
  assert.equal(reads, 1);

  // 2. Fresh spec -> mode: "wave", getChildren called once across startOrder + startSpecWave
  const fresh = specWorld();
  let specReads = 0;
  const origFreshChildren = fresh.deps.linear.getChildren;
  fresh.deps.linear.getChildren = async (id) => { specReads++; return origFreshChildren(id); };
  const waveRes = await startOrder(specPayload, fresh.deps);
  assert.equal(waveRes.mode, "wave");
  assert.equal(specReads, 1);

  // 3. Wave continuation (payload.spec set) -> skips startOrder pre-fetch, calls getChildren once inside startSpecWave
  const cont = specWorld();
  cont.w.tickets[SPEC_ID].state = IN_PROGRESS;
  cont.w.remote.add(SPEC_BRANCH);
  let contReads = 0;
  const origContChildren = cont.deps.linear.getChildren;
  cont.deps.linear.getChildren = async (id) => { contReads++; return origContChildren(id); };
  const contRes = await startOrder({ ...specPayload, spec: { priorStateId: "todo", setAside: [] } }, cont.deps);
  assert.equal(contRes.mode, "wave");
  assert.equal(contReads, 1);
});
```

- [ ] **Step 2: Run `test/foreman.test.ts` to verify failure**

Run: `node --import tsx --test test/foreman.test.ts`
Expected: FAIL (`startOrder` not exported yet / `./lines/ship-spec/fakes.ts` not moved yet).

- [ ] **Step 3: Move `ship-ticket` and `ship-spec` modules into `src/lines/`, wire `startOrder()` in `src/foreman.ts` and `src/main.ts`, and move line tests**

Create directories and move files:

```bash
mkdir -p src/lines/ship-spec test/lines/ship-spec
git mv src/run.ts src/lines/ship-ticket.ts
git mv src/graph.ts src/lines/ship-spec/graph.ts
git mv src/spec-text.ts src/lines/ship-spec/text.ts
git mv src/spec-finish.ts src/lines/ship-spec/finish.ts
git mv src/spec-start.ts src/lines/ship-spec/start.ts
git mv src/spec-build.ts src/lines/ship-spec/build.ts
git mv src/spec-merge.ts src/lines/ship-spec/merge.ts

git mv test/run.test.ts test/lines/ship-ticket.test.ts
git mv test/graph.test.ts test/lines/ship-spec/graph.test.ts
git mv test/spec-text.test.ts test/lines/ship-spec/text.test.ts
git mv test/spec-finish.test.ts test/lines/ship-spec/finish.test.ts
git mv test/spec-start.test.ts test/lines/ship-spec/start.test.ts
git mv test/spec-build.test.ts test/lines/ship-spec/build.test.ts
git mv test/spec-merge.test.ts test/lines/ship-spec/merge.test.ts
git mv test/spec-fakes.ts test/lines/ship-spec/fakes.ts
```

In `src/lines/ship-ticket.ts`:
- Remove temporary re-exports from `./foreman.ts`; import `CI_NOTE, PR_SETTING, leaveInProgress, sessionStopped, workflowNote, type AgentInput, type GitDeps, type Kit, type Linear, type PrDeps, type RunState` from `../foreman.ts`.
- Export `ShipTicketDeps` (formerly `RunDeps`), `ShipTicketResult`, and `shipTicket` (formerly `runTicket`).

In `src/lines/ship-spec/start.ts`:
- Export `WaveEntry`, `SpecWaveResult`, `ShipSpecDeps` (`ShipTicketDeps & { runPlan(a: AgentInput): Promise<PlanResult>; runMerge(a: AgentInput): Promise<MergeResult>; defaultBranch: string }`), `oursOf`, and `startSpecWave(payload: Payload, deps: ShipSpecDeps, preloadedChildren?: Child[]): Promise<SpecWaveResult>`.
- Remove the `if (!payload.spec && !open) return { mode: "ticket", ... }` branch (that routing now lives in `src/foreman.ts`'s `startOrder()`!).
- Use `preloadedChildren ?? await linear.getChildren(issueId)` inside `Promise.all` so standalone unit tests calling `startSpecWave(payload, deps)` still fetch `children` automatically while `startOrder` passes `children` without re-fetching.

In `src/lines/ship-spec/{build,merge,finish,graph,text}.ts`:
- Update relative imports (`../../foreman.ts`, `../../conditions.ts`, `../../linear.ts`, `../../outcome.ts`, `../../prompt.ts`, `../../watch.ts`, `../../stations/*.ts`, `./graph.ts`, `./text.ts`, `./finish.ts`, `./start.ts`, `./build.ts`).

In `src/foreman.ts`:
- Import `shipTicket, type ShipTicketDeps, type ShipTicketResult` from `./lines/ship-ticket.ts` and `startSpecWave, type ShipSpecDeps, type SpecWaveResult` from `./lines/ship-spec/start.ts`.
- Export `type ForemanDeps = ShipSpecDeps` and `type StartResult = { mode: "ticket"; result: ShipTicketResult } | SpecWaveResult`.
- Add `startOrder`:

```ts
const isFinishedState = (type: string) => type === "completed" || type === "canceled";

export async function startOrder(payload: Payload, deps: ForemanDeps): Promise<StartResult> {
  if (payload.spec) {
    selectLine({ isSpecContinuation: true, hasOpenChildren: false });
    return startSpecWave(payload, deps);
  }
  const children = await deps.linear.getChildren(payload.issueId);
  const line = selectLine({
    isSpecContinuation: false,
    hasOpenChildren: children.some((c) => !isFinishedState(c.state.type)),
  });
  if (line === "ship-spec") return startSpecWave(payload, deps, children);
  return { mode: "ticket", result: await shipTicket(payload, deps) };
}
```

In `src/main.ts`:
- Replace imports from `./run.ts`, `./spec-start.ts`, `./spec-build.ts`, `./spec-merge.ts` with:
  - `import { bindLinear, payloadSchema, startOrder, type ForemanDeps } from "./foreman.ts";`
  - `import { buildTicket } from "./lines/ship-spec/build.ts";`
  - `import { mergeWave, readOutcomes } from "./lines/ship-spec/merge.ts";`
- Type `deps: ForemanDeps` and in `case "start":` call `const r = await startOrder(payload, deps);`.

Update imports in moved test files:
- `test/lines/ship-ticket.test.ts`: import `shipTicket, type ShipTicketDeps` from `../../src/lines/ship-ticket.ts`, `payloadSchema, type RunState` from `../../src/foreman.ts`, and update remaining `../src/` -> `../../src/`, replacing `runTicket(` calls with `shipTicket(`.
- `test/lines/ship-spec/{fakes.ts,graph.test.ts,text.test.ts,finish.test.ts,start.test.ts,build.test.ts,merge.test.ts}`: update `../src/` -> `../../../src/`. In `test/lines/ship-spec/start.test.ts`, remove the `"no open sub-issues: today's ticket run"` test (now covered in `test/foreman.test.ts` on `startOrder`) and call `startSpecWave`.
- `test/git.test.ts`: update `import { mergeMessage } from "../src/lines/ship-spec/text.ts";`.

- [ ] **Step 4: Run full test suite, typecheck, and worker dry-run**

Run:
```bash
npm test && npm run typecheck && npx wrangler deploy --dry-run
```
Expected: PASS across all unit tests, `tsc --noEmit`, and `wrangler deploy --dry-run`.

- [ ] **Step 5: Commit**

```bash
git add src/ test/
git commit -m "refactor: organize ship-ticket and ship-spec under src/lines/ behind Foreman startOrder"
```

---

### Task 5: Create `GLOSSARY.md` & `ARCHITECTURE.md` and Update `CLAUDE.md`, `README.md`, `docs/setup.md`, and `docs/agents/issue-tracker.md`

**Files:**
- Create: `GLOSSARY.md`
- Create: `ARCHITECTURE.md`
- Modify: `CLAUDE.md`
- Modify: `README.md`
- Modify: `docs/setup.md`
- Modify: `docs/agents/issue-tracker.md`

**Interfaces:**
- Consumes: Domain language and architecture diagrams defined in `docs/superpowers/specs/2026-12-03-factory-architecture-design.md`
- Produces: Complete, synchronized documentation hierarchy with `GLOSSARY.md`, `ARCHITECTURE.md`, leaned-out `CLAUDE.md`, and Hopper/workflow setup docs

- [ ] **Step 1: Create `GLOSSARY.md` at the repository root**

Write `GLOSSARY.md` with zero implementation details (no file paths, frameworks, or vendor product names):

```markdown
# Factory

An automated software engineering plant where an Owner delegates issues to a single representative (the Foreman, named **Hopper** by default), who routes each Order onto the right Production Line and coordinates specialist Stations to deliver verified work.

## Roles

**Factory**:
The automated software engineering plant that turns delegated Orders into verified deliverables (pull requests, specs, or research findings).
_Avoid_: Bot, platform, agent

**Owner**:
The person who delegates work to the Foreman and makes decisions at Decision Gates.
_Avoid_: User, client, requester

**Foreman**:
The Factory's single representative in the issue tracker (named **Hopper** by default). Receives delegated Orders, selects the Line, coordinates Stations, owns every tracker write, and speaks to the Owner in first person.
_Avoid_: Bot, dispatcher, orchestrator

## Floor Structure

**Line** *(full: **Production Line**)*:
An end-to-end sequence of Stations and Gates that turns an Order into a specific deliverable (such as shipping a Ticket, shipping a Spec, breaking down an idea, or researching a question).
_Avoid_: Workflow, pipeline, mode, procedure

**Station**:
A self-contained specialist unit with one responsibility, one prompt, and a typed result. A Station never contacts the issue tracker or knows which Line invoked it.
_Avoid_: Machine, step, droid, minion, pass

**Run**:
One unattended execution started by an Owner action (delegation or reply), continuing across Stations until the Line completes its deliverable or stops at a Decision Gate.
_Avoid_: Session

**Session**:
The conversation thread attached to an Order in the issue tracker where the Owner and Foreman exchange progress, questions, and decisions across Runs.
_Avoid_: Thread, chat, run

**Decision Gate**:
A point where the Foreman pauses the Run and asks the Owner in the Session (missing information, design proposal, blocked question, or pull request review).

**Quality Gate**:
An automated check inside a Run (test suite, typecheck, merge check, or review Station) that requires no Owner action.

## Work & Spec Scheduling

**Order**:
Any issue delegated to the Foreman to start or continue a Run.

**Ticket**:
A single actionable issue with no open sub-issues, either standalone or a direct sub-issue of a Spec.
_Avoid_: Sub-ticket, task, card, story

**Spec**:
A parent issue with one or more open sub-issues (its Tickets), ordered by blocking links and delivered together as a single pull request.
_Avoid_: Epic, parent ticket, project

**Wave**:
One parallel batch of ready Tickets built and merged together while shipping a Spec.
_Avoid_: Batch, phase, stage

**Ready**:
A Ticket inside a Spec that is not merged, Done, or Canceled, and whose blockers inside the Spec are merged, Done, or Canceled (and whose blockers outside the Spec are Done or Canceled).

**Merged**:
A Ticket whose changes are recorded on the Spec's integration branch.

**Busy elsewhere**:
An unmerged Ticket inside a Spec that is already In Progress or In Review outside the current Wave; its dependents wait until it is Done or Canceled.

**Set aside**:
A Ticket in a Spec that ended the Run stuck, failed, stopped individually, or unmerged, together with every Ticket that depends on it.
```

- [ ] **Step 2: Create `ARCHITECTURE.md` at the repository root**

Write `ARCHITECTURE.md` containing the 73-column visual diagram, the four execution layers (Worker, Reusable Workflow, Foreman, Lines & Stations), and the multi-file seams moved from `CLAUDE.md`:

```markdown
# Architecture

An Order delegated to **Hopper** (the Foreman) in Linear moves across processes that share only Linear and git as their source of truth:

```text
          ┌───────────────────────────────────────────────────┐
          │  Linear                                           │
          │  Owner delegates Order (or replies) to @Hopper    │
          └─────────────────────────┬─────────────────────────┘
                                    │ AgentSessionEvent webhook
                                    ▼
          ┌───────────────────────────────────────────────────┐
          │  Worker (src/worker.ts)                           │
          │  Verifies signature & conditions (<5s, web-only)  │
          └─────────────────────────┬─────────────────────────┘
                                    │ repository_dispatch "factory-run"
                                    │ (ids only)
                                    ▼
┌───────────────────────────────────────────────────────────────────────┐
│  Target Repo (.github/workflows/factory.yml -> run.yml)               │
├───────────────────────────────────────────────────────────────────────┤
│  Foreman (src/foreman.ts): owns lock, stop-watch, run-state & Linear  │
│  selectLine(): 1. Structure/Continuation -> 2. Label -> 3. Intent     │
└───────────────────────────────────┬───────────────────────────────────┘
                 ┌──────────────────┴──────────────────┐
                 ▼                                     ▼
┌─────────────────────────────────┐   ┌─────────────────────────────────┐
│  Line: ship-ticket (1 job)      │   │  Line: ship-spec (wave jobs)    │
│  src/lines/ship-ticket.ts       │   │  src/lines/ship-spec/*          │
├─────────────────────────────────┤   ├─────────────────────────────────┤
│  [triage]  (Gate: propose/ask)  │   │  start: sync + [plan] (>=2)     │
│     │                           │   │     │                           │
│     ▼                           │   │     ▼                           │
│  [implement]                    │   │  build (xN): [triage] -> [impl] │
│     │                           │   │     │                           │
│     ▼                           │   │     ▼                           │
│  Pull Request  -> In Review     │   │  merge: [merge] -> loop / 1 PR  │
└─────────────────────────────────┘   └─────────────────────────────────┘

┌───────────────────────────────────────────────────────────────────────┐
│  [station] = src/stations/{triage,implement,plan,merge}.ts            │
│  Sandboxed in bwrap (Claude token only); pure input -> typed output.  │
└───────────────────────────────────────────────────────────────────────┘
```

## Layers

1. **Worker** (`src/worker.ts`, Cloudflare). Receives signed `AgentSessionEvent` webhooks from Linear, looks the Order up, checks conditions (`src/conditions.ts`), and sends `repository_dispatch` `factory-run` to the target repository within Linear's 5-second budget. The payload carries IDs only.
2. **Reusable workflow** (`.github/workflows/run.yml`). Runs in the **target** repository, called by a copy of `templates/factory.yml` at `.github/workflows/factory.yml` (this repository's own copy lives at `.github/workflows/factory.yml` calling `./.github/workflows/run.yml`). Checks out the target and this repository side by side and runs `src/main.ts`; `src/cleanup.ts` runs last on failure or cancellation.
3. **Foreman** (`src/foreman.ts`). Owns shared runtime state (`Payload`, `RunState`, Linear bindings, stop-watch helpers, `cleanup`) and `startOrder()` / `selectLine()`, routing incoming Orders onto a Production Line:
   - **Tier 1 (Structure & continuation):** `payload.spec` or open sub-issues -> `ship-spec`; otherwise falls through (`ship-ticket` today).
   - **Tier 2 (Explicit Line label — seam):** Optional Line labels (`research`, `plan`) select their Line directly (`design` is a Decision Gate switch inside `ship-ticket`, not a Line).
   - **Tier 3 (Intent classification — seam):** Reached only on a brand-new, unlabeled single issue once non-ship single-issue Lines exist.
4. **Lines & Stations** (`src/lines/`, `src/stations/`). Each Station runs Claude Code inside Sandcastle's `bwrap()` with its own prompt, model, timeout, and Zod output schema, never touching Linear directly as an agent:
   - **`ship-ticket`** (`src/lines/ship-ticket.ts`): runs in `start` as `src/stations/triage.ts` (`prompts/triage.md`, skipped only when the latest app triage comment is `## Agent Brief` and the Ticket lacks `design`), then `src/stations/implement.ts` (`prompts/implement.md`), then pushes and opens the PR.
   - **`ship-spec`** (`src/lines/ship-spec/`): runs waves of three jobs in `run.yml`—`start` (`start.ts`) syncs the default branch, computes ready Tickets (`graph.ts`, at most 5), and for two or more runs `src/stations/plan.ts` (`prompts/plan.md`); `build` (`build.ts`) runs one runner per Ticket (`triage` -> `implement` on a branch cut from the spec branch); `merge` (`merge.ts`) merges built Tickets into the spec branch (using `src/stations/merge.ts` / `prompts/merge.md` for two or more), then dispatches the next Wave (`factory-run`) or finishes via `finish.ts` with one PR.

## Cross-File Seams

- **Conditions run twice.** `src/conditions.ts` runs in the Worker and again at the start of a Line, because Orders change between dispatch and start, and anyone with repository write access can send `repository_dispatch`.
- **Order state is the lock.** A Run moves the Ticket or Spec from the state it had (Todo, Backlog, or Triage) to In Progress. `requestedAt` (the webhook's timestamp) is compared against later moves, stops, and dismissals, since Linear Sessions are reused across Runs.
- **Runs vs. Stations.** An Owner action starts a Run; everything the Factory does unattended stays in that Run until it delivers or hits a Decision Gate. Each Station is a function in `src/stations/` and a collapsible section in the Actions log.
- **`run-state.json`** in `RUNNER_TEMP` is how the active Line tells `src/cleanup.ts` what to restore. It is written before moving the Order to In Progress, and `reported` becomes `true` only after the final Linear writes.
- **Specs.** Jobs share IDs only, through job outputs, dispatch payloads, and `outcome-<id>.json` artifacts; planner wave notes and builder summaries travel as Linear comments (`src/lines/ship-spec/text.ts`). "Merged" is the `Factory-Ticket` trailer on the spec branch, never Linear state. The Spec's state locks the Spec Run; each Ticket's state locks its builder. `merge` runs whatever the builders did, and on a GitHub cancel only restores.
- **Order matters on stop.** The Foreman removes itself as `delegate` before posting a stop/handoff closing message, because Linear holds replies written during a Run and delivers them when that closing message arrives.
- **Two Nodes.** Factory scripts always run on Node 24 (`FACTORY_NODE_BIN`); the target's `.nvmrc` version comes first on `PATH` for the sandboxed agent.
```

- [ ] **Step 3: Prune `CLAUDE.md` to replace inline `## Architecture` with sharp context pointers**

Update `CLAUDE.md`:
1. In `## Commands`, update the single-file test example to `test/lines/ship-ticket.test.ts`:
   ```bash
   npm test                                                                      # all tests
   node --import tsx --test test/lines/ship-ticket.test.ts                       # one file
   node --import tsx --test --test-name-pattern "stop" test/lines/ship-ticket.test.ts   # one test
   npm run typecheck
   npx wrangler deploy --dry-run                                                 # worker still bundles
   actionlint                                                                    # complains only about job.workflow_repository / job.workflow_sha and concurrency's queue key, which work
   ```
   And update the prose line right below:
   `src/main.ts` and `src/cleanup.ts` run on import and need a GitHub runner, so tests cover `src/foreman.ts`, `src/lines/`, and `src/stations/` with injected dependencies instead. Merging to `main` is a release: target repos call the reusable workflow (`.github/workflows/run.yml`) at `@main`. The worker is separate and changes only on `npx wrangler deploy`.
2. Remove the `## Architecture` section (now in `ARCHITECTURE.md`).
3. Keep `## Invariants` intact (adding `src/`'s persona neutrality alongside the existing no-hardcoded-bot-names bullet).
4. Under `## Where to look`, lead with sharp context pointers:
   - Domain vocabulary (`Factory`, `Foreman` / `Hopper`, `Order`, `Line`, `Station`, `Run`, `Session`, `Gate`): `GLOSSARY.md`. Read before naming modules, types, prompts, or user-facing docs.
   - Execution flow, module boundaries (`worker`, `foreman`, `lines`, `stations`), `run.yml` jobs, locks, `run-state.json`, and wave seams: `ARCHITECTURE.md`. Read before changing how runs route, lock, merge, or recover.
   - Design contracts and historical decisions: `docs/superpowers/specs/2026-12-03-factory-architecture-design.md`, `docs/superpowers/specs/2026-12-01-linear-implement-design.md`, and `docs/superpowers/specs/2026-12-02-spec-implement-design.md`.
   - What is proven on real services, untested, or a known issue: `docs/verify-first.md`.
   - Linear (`Hopper`), GitHub App, worker, and target-repo setup: `docs/setup.md`. Update it with any change a person setting up would notice.

- [ ] **Step 4: Update `README.md`, `docs/setup.md`, and `docs/agents/issue-tracker.md` for Hopper, `templates/factory.yml`, `run.yml`, and `factory-run`**

In `README.md`:
- Update intro and flow diagram to reference delegating a Ticket or Spec to **Hopper** (your Factory's Foreman), `templates/factory.yml` -> `run.yml`, Foreman routing into `ship-ticket` or `ship-spec`, and Stations (`triage`, `implement`, `plan`, `merge`).

In `docs/setup.md`:
- Step 3 ("Create the Linear app"): change `oauth.client_name=factory` in the link to `oauth.client_name=Hopper`, and explain that `Hopper` is the default Foreman name you delegate to in Linear (you may choose any name you prefer; the code resolves its own identity from the token).
- Step 5: `The app Hopper can now be picked as a ticket's delegate.`
- Step 6.1: `Copy templates/factory.yml to .github/workflows/factory.yml in the repository and commit it to the default branch.`
- Step 6.4: point at `amitbaz/factory/.github/workflows/run.yml@main` and replace the old `implement-ticket.yml` callout with an upgrade note for installs from before `run.yml` / `factory-run`:
  > Set up when the caller used `factory-ticket` and `factory.yml@main`? Copy [`templates/factory.yml`](../templates/factory.yml) over `.github/workflows/factory.yml` in each target repository and redeploy the worker (`npx wrangler deploy`), which now dispatches `factory-run` into `run.yml`. Do both together: an old caller and a new worker, or the reverse, start nothing. You can also rename your Linear app from `factory` to `Hopper` on its Linear settings page without changing any secrets or tokens.
- Step 8 ("Try it") & "What happens" / "Specs" tables: update `factory` delegate references (e.g., ``take the ticket off `factory` `` -> ``take the ticket off `Hopper` ``, ``Set its **Delegate** to `Hopper` ``) while distinguishing "the factory" (the system) from `Hopper` (the delegate in Linear). Add a pointer to `2026-12-03-factory-architecture-design.md` at the bottom.

In `docs/agents/issue-tracker.md`:
- Update line 26 from `.github/workflows/factory-ticket.yml` / `factory.yml` / `factory app` to `.github/workflows/factory.yml` calling `run.yml` and delegating to `Hopper`.

- [ ] **Step 5: Verify everything and commit**

Run all checks plus a stale-reference audit across live code, workflows, templates, and active docs:

```bash
npm test && npm run typecheck && npx wrangler deploy --dry-run && actionlint
grep -rn "factory-ticket" src/ test/ .github/ templates/ CLAUDE.md ARCHITECTURE.md GLOSSARY.md README.md
```

Expected: All 4 verification commands succeed; `grep` returns zero matches in active code/workflows/root docs (only the historical upgrade note in `docs/setup.md` and historical specs/plans mention `factory-ticket`).

Commit:

```bash
git add GLOSSARY.md ARCHITECTURE.md CLAUDE.md README.md docs/setup.md docs/agents/issue-tracker.md
git commit -m "docs: add GLOSSARY.md and ARCHITECTURE.md and introduce Hopper in setup docs"
```
