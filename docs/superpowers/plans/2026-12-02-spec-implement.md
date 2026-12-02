# Implement a Whole Spec — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delegating a Linear issue that has sub-issues builds every open sub-issue in waves of parallel builder jobs, merges each into one spec branch, and ends in one PR that closes the spec and every ticket.

**Architecture:** The reusable workflow gets three jobs. `start` either runs today's single-ticket path unchanged or, for a spec, plans a wave (graph from Linear, merged set from the spec branch's merge-commit trailers, optional planner agent) and outputs the wave's ids. `build` is a matrix, one job per wave ticket, running today's triage/implement stations on a ticket branch cut from the spec branch. `merge` merges the wave (plain git for one ticket, the merger agent for two or more), then dispatches the next wave or finishes the spec (PR, question, stop, failure). State between jobs is rebuilt from Linear and git; only ids travel through job outputs, artifacts and dispatch payloads.

**Tech Stack:** TypeScript on Node 24 via tsx, `node:test`, zod, `@ai-hero/sandcastle` 0.16.1 (`bwrap`), Linear GraphQL, GitHub Actions (matrix, artifacts, `repository_dispatch`).

**Spec:** `docs/superpowers/specs/2026-12-02-spec-implement-design.md`

## Global Constraints

- Read `CLAUDE.md` "Invariants" first. Logs carry fixed step names and error class names only; `SafeError` for loggable messages; no ticket, spec or agent text in the Actions log, in step `env`, in job outputs, in artifacts, or in dispatch payloads. Only ids, identifiers, state ids and fixed kinds travel between jobs.
- The factory's contract is Linear's structure only: parent issue, direct sub-issues, `blocks` relations, states, labels. Nothing may depend on a spec template, section names or a skill.
- A spec is a delegated issue with at least one open direct sub-issue (state type not `completed`/`canceled`). No `spec` label.
- Single-ticket behavior is unchanged: every existing test in `test/run.test.ts` and `test/worker.test.ts` keeps passing (only additions).
- Agents never call Linear. Every Linear write is in `src/`.
- Merge commits for tickets: `git merge --no-ff`, message `Merge <IDENTIFIER>: <title>` + blank line + trailer `Factory-Ticket: <issue uuid>`.
- At most 5 tickets per wave (`MAX_WAVE = 5`).
- Time limits: planner 30 minutes, merger agent 60 minutes, builder as today (triage 30, implement 120). Jobs: `start` 180, `build` 180, `merge` 90 minutes; each agent step's timeout 10 minutes under its job's.
- Prompts are filled by `src/prompt.ts` and passed inline; never sandcastle's `promptFile`.
- Worker code (`src/worker.ts` and everything it imports) stays free of `node:` imports. `LINEAR_SCOPES` does not change.
- The target repo's caller workflow (`examples/factory.yml`) does not change.

## Review Focus

- A ticket set aside in an early wave is not rebuilt by later waves of the same spec run, and is rebuilt after a reply (Task 7 `merge: set-aside carried to the next dispatch`, Task 6 `start: fresh run ignores old set-aside`).
- A ticket built but not merged is restored to the state it had, and the next spec run builds it again instead of calling it busy (Task 3 `ours` test, Task 7 `not merged` test, Task 6 build-retry test).
- A fresh dispatch for a spec that is In Progress (a re-delegation, a forged dispatch) is skipped with no writes, and a continuation for a spec that is no longer In Progress or delegated is skipped with no writes (Task 6).
- Hostile ticket or spec text never reaches outputs or files that leave the job: `start`'s outputs and `build`'s outcome file hold only ids, identifiers and fixed kinds (Task 6 and Task 7 assert the exact serialized shape with a hostile title).
- A stop during a wave: builders abort and push partial work, the merge job merges nothing, opens no PR, dispatches nothing, removes the delegate before its closing message (Task 7 stop test, Task 6 build stop test).

---

### Task 1: Verify GitHub Actions behavior first

Throwaway spike on `amitbaz/sandcastle-dummy` (the repo every earlier design was proven on). Nothing from it is merged into this repo except the record in `docs/verify-first.md`.

**Files:**
- Create (in sandcastle-dummy, on a branch `spike/waves`, deleted afterwards): `.github/workflows/spike-caller.yml`, `.github/workflows/spike-waves.yml`
- Modify: `docs/verify-first.md` (this repo)

- [ ] **Step 1: Write the spike.** `spike-caller.yml`: `on: repository_dispatch: types: [spike-wave]`, `permissions: contents: write`, one job calling `./.github/workflows/spike-waves.yml` (`workflow_call`). `spike-waves.yml` has `concurrency: { group: spike-${{ github.event.client_payload.id }}, cancel-in-progress: false, queue: max }` and jobs:
  - `start`: outputs `wave` = `[{"id":"a"},{"id":"b"}]` via `$GITHUB_OUTPUT`.
  - `build`: `needs: start`, `strategy: { fail-fast: false, matrix: { t: ${{ fromJSON(needs.start.outputs.wave) }} } }`; writes `{"id": "<t.id>"}` to `$RUNNER_TEMP/outcome.json`, uploads artifact `outcome-${{ matrix.t.id }}`; leg `b` then runs `exit 1`.
  - `merge`: `needs: [start, build]`, `if: always() && needs.start.result == 'success'`; downloads `pattern: outcome-*`, `merge-multiple: true`, lists the files; if `client_payload.n < 2`, sends `gh api repos/${{ github.repository }}/dispatches -f event_type=spike-wave -F client_payload[id]=x -F client_payload[n]=$((n+1))` with `GH_TOKEN: ${{ github.token }}`, then sleeps 60 s.
- [ ] **Step 2: Run it.** `gh api repos/amitbaz/sandcastle-dummy/dispatches -f event_type=spike-wave -F client_payload[id]=x -F client_payload[n]=0`, then while run 1's `merge` sleeps, send a second dispatch with `n=5`.
- [ ] **Step 3: Check and record** in `docs/verify-first.md` under a new `## Spec waves` table, with run links:
  1. Matrix built from a job output, inside a reusable workflow called from `repository_dispatch`.
  2. `merge` ran although leg `b` failed, and saw both artifacts (`b`'s upload ran before its `exit 1`).
  3. The `GITHUB_TOKEN` dispatch started run 2.
  4. With `queue: max`, both pending runs waited and ran in order; without it (rerun with the key removed), record which pending run was cancelled.
  Expected: 1–3 pass. **If 1, 2 or 3 fails, stop and report to Amit: the wave design depends on them.** If 4 fails, the plan continues and Task 9 drops `queue: max` and records the risk in the doc's Known issues.
- [ ] **Step 4: Clean up** the spike branch in sandcastle-dummy. Commit the record here: `docs: spec-wave GitHub Actions behavior verified`.

---

### Task 2: Linear reads for specs

**Files:**
- Modify: `src/linear.ts`, `src/run.ts` (`bindLinear` only)
- Test: `test/linear.test.ts`

**Interfaces:**
- Produces (in `src/linear.ts`):
  - `Ticket` gains `parent: { id: string; identifier: string; delegateId: string | null; stateType: string } | null` and `blockers: { id: string; identifier: string; stateType: string }[]` (from `inverseRelations(first: 50) { nodes { type issue { id identifier state { type } } } }`, keeping only `type === "blocks"`; `relatedIssue` is this issue).
  - `export type Child = { id: string; identifier: string; title: string; branchName: string; state: State; teamStates: State[]; sortOrder: number; blockers: { id: string; identifier: string; stateType: string }[] }`
  - `getChildren(gql: Gql, issueId: string): Promise<Child[]>` — `issue(id) { children(first: 50) { nodes { id identifier title branchName subIssueSortOrder state {…} team { states(first: 100) {…} } inverseRelations(first: 50) {…} } } }`, sorted by `sortOrder` ascending (`subIssueSortOrder ?? 0`).
  - `postComment(gql, issueId, body): Promise<string>` now returns the new comment's id (`commentCreate { success comment { id } }`; `success: false` throws `SafeError` as today).
  - `getComment(gql: Gql, id: string): Promise<{ body: string; authorId: string | null }>`.
  - `bindLinear` gains `getChildren(issueId)` and `getComment(id)`; `postComment` returns `Promise<string>`.

- [ ] **Step 1: Write the failing tests** in `test/linear.test.ts` (fake-gql style):
  - `getTicket` maps `parent: { id: "p", identifier: "ABC-9", delegate: { id: "app" }, state: { type: "started" } }` to `{ id: "p", identifier: "ABC-9", delegateId: "app", stateType: "started" }`, and `parent: null` to `null`.
  - `getTicket` keeps only `blocks` relations: nodes `[{type:"blocks", issue:{id:"b1",identifier:"ABC-2",state:{type:"unstarted"}}}, {type:"related", …}]` → `blockers` has `b1` only.
  - `getChildren` maps two nodes and returns them sorted by `subIssueSortOrder` (input `[2, 1]` → output order `[1, 2]`); a missing `subIssueSortOrder` sorts as 0.
  - `postComment` returns `"c1"` from `{ commentCreate: { success: true, comment: { id: "c1" } } }`.
  - `getComment("c1")` maps `user: { id: "app" }` to `authorId: "app"` and `user: null` to `null`.
- [ ] **Step 2: Run** `node --import tsx --test test/linear.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** the changes in `src/linear.ts` and `bindLinear`. Existing callers of `postComment` ignore the id.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — expect PASS (the run and worker tests' fake tickets gain `parent: null, blockers: []`; the run test's fake `postComment` returns `"c1"`).
- [ ] **Step 5: Commit** `feat: linear reads for specs: parent, blockers, children, comment ids`.

---

### Task 3: The wave graph

Pure functions; no `node:` imports.

**Files:**
- Create: `src/graph.ts`, `test/graph.test.ts`

**Interfaces:**
- Consumes: `Child` (Task 2).
- Produces:
  - `export const MAX_WAVE = 5`
  - `export type Graph = { wave: Child[]; setAside: Set<string>; busy: Child[]; waiting: Child[]; done: boolean }`
  - `planWave(children: Child[], i: { merged: Set<string>; setAside: Set<string>; ours: Set<string> }, max = MAX_WAVE): Graph`

Definitions (copy into the doc comment):
- finished: state type `completed` or `canceled`.
- satisfied blocker: inside the spec, merged or finished; outside the spec, finished.
- `setAside` in the result: the input set plus every child that depends on one of them, directly or not (through `blockers` inside the spec).
- busy: unfinished, not merged, state type `started`, and not in `ours`.
- candidates: unfinished, not merged, not set aside, not busy. `wave`: candidates whose blockers are all satisfied, in `sortOrder`, first `max`. `waiting`: the other candidates.
- `done`: every child is merged or finished.

- [ ] **Step 1: Write the failing tests** (`test/graph.test.ts`, a `child(id, blockers = [], stateType = "unstarted", sortOrder)` helper):
  - `"chain: only the head is ready"`: a ← b ← c → wave `[a]`, waiting `[b, c]`.
  - `"merged blocker frees its dependents"`: merged `{a}` → wave `[b]`.
  - `"fan-out: siblings share a wave, in sortOrder"`: b and c blocked by merged a, sortOrder c=1, b=2 → wave `[c, b]`.
  - `"max caps the wave"`: 7 independent children, max 5 → wave length 5, waiting length 2.
  - `"outside blocker counts only when finished"`: blocker `x` (not a child) `unstarted` → waiting; `completed` → wave.
  - `"set-aside closes over dependents"`: a ← b ← c, setAside `{a}` → result setAside `{a, b, c}`, wave `[]`.
  - `"busy: started and not ours"`: a `started` → busy `[a]`, not in wave; with `ours {a}` → a in wave.
  - `"finished and merged children are skipped; all of them means done"`: a `completed`, b merged → `done: true`, wave `[]`.
  - `"cycle: neither is ready, both wait"`: a ↔ b → wave `[]`, waiting `[a, b]`, `done: false`.
- [ ] **Step 2: Run** `node --import tsx --test test/graph.test.ts` — expect FAIL.
- [ ] **Step 3: Implement `planWave`** in `src/graph.ts`.
- [ ] **Step 4: Run** the test — expect PASS.
- [ ] **Step 5: Commit** `feat: wave graph for spec tickets`.

---

### Task 4: Conditions for specs and their tickets

**Files:**
- Modify: `src/conditions.ts`, `src/worker.ts` (passes `parent`, `blockers`)
- Test: `test/conditions.test.ts`, `test/worker.test.ts`

**Interfaces:**
- Consumes: `Ticket.parent`, `Ticket.blockers` (Task 2).
- Produces: `Checkable` gains `parent: Ticket["parent"]` and `blockers: Ticket["blockers"]`. `checkConditions` adds, in this order after the existing checks, only when `parent` is non-null:
  - `parent.delegateId === appUserId && parent.stateType === "started"` → missing `` `Its spec ${parent.identifier} is being built by me, and that run will build this ticket too.` ``
  - otherwise, blockers whose `stateType` is not `completed`/`canceled` → missing `` `Finish its blockers first (${ids.join(", ")}), or delegate the spec ${parent.identifier} to build them together.` `` (`ids` = blocker identifiers in the order given).

- [ ] **Step 1: Write the failing tests.** `test/conditions.test.ts`: a ticket with no parent and an open blocker passes; a ticket with a parent and blockers `ABC-2` (unstarted), `ABC-3` (completed) fails with exactly the blockers sentence naming `ABC-2` only; a ticket whose parent is `started` and delegated to the app fails with the spec sentence; a parent `started` but delegated to someone else does not trigger it. `test/worker.test.ts`: a delegated ticket with a parent and an open blocker gets an elicitation containing the blockers sentence and no dispatch.
- [ ] **Step 2: Run** `node --import tsx --test test/conditions.test.ts test/worker.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** `run.ts` and `worker.ts` already spread the ticket into `checkConditions`; make sure `parent` and `blockers` reach it.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — expect PASS.
- [ ] **Step 5: Commit** `feat: refuse a lone ticket whose spec or blockers are unfinished`.

---

### Task 5: Shared watch, branch bases, git merges, prompts

Everything the three roles need from the existing modules, with today's behavior kept.

**Files:**
- Create: `src/watch.ts`, `src/spec-text.ts`, `prompts/plan.md`, `prompts/merge.md`
- Modify: `src/run.ts`, `src/implement.ts`, `src/git.ts`, `src/prompt.ts`, `prompts/implement.md`, `prompts/triage.md`
- Test: `test/watch.test.ts`, `test/spec-text.test.ts`, `test/git.test.ts`, `test/prompt.test.ts`, `test/run.test.ts` (must pass unchanged)

**Interfaces:**
- Produces (`src/watch.ts`): `createWatch(o: { linear: Pick<Linear, "postActivity">; sessionId: string; isStopped: () => Promise<boolean>; now: () => number; every: RunDeps["every"]; log: RunDeps["log"]; setup: string; progressPrefix?: string }): { watch: Kit["watch"]; wasStopped(): boolean }`. Behavior moved verbatim from `runTicket`'s `watchAgent` (minute stop check, limit abort, progress every 9 minutes as `${progressPrefix ?? ""}Still working (N minutes).`). `runTicket` uses it.
- Produces (`src/implement.ts`): `implement(ticket, kit, deps, isStopped, opts: { base?: string; extra?: PromptExtra } = {})`. With `base` (a spec branch name):
  - choice is `{ branch: ticket.branchName, continueFrom: lookBranch(branch).exists, openPr: null }` (no PR lookup);
  - `start = git.prepareBranch(choice, base)`;
  - when continuing, `git.merge(branch, `refs/remotes/origin/${base}`, `Merge ${base} into ${branch}`)`; on `false` the prompt gets `mergeFirst: base` (and `git.track(base)` makes `refs/heads/${base}` exist for the agent);
  - `toDeliver = countCommits(`refs/remotes/origin/${base}`, branch)`.
  Without `base`, unchanged.
- Produces (`src/git.ts`, on the object `createGit` returns; add to `RunDeps["git"]`):
  - `prepareBranch(choice, base?: string): Promise<string>` — a new branch starts from `refs/remotes/origin/${base ?? defaultBranch}`.
  - `track(branch: string): Promise<void>` — `refs/heads/<branch>` set from `refs/remotes/origin/<branch>`.
  - `merge(into: string, from: string, message: string): Promise<boolean>` — in a temporary `git worktree` on local branch `into`: `merge --no-ff -m message from`; on conflict `merge --abort`, return `false`; always remove the worktree.
  - `trailers(branch: string): Promise<string[]>` — values of `Factory-Ticket` trailers on `refs/heads/<branch>` (`log --format=%(trailers:key=Factory-Ticket,valueonly)`), non-empty lines.
  - `contains(branch: string, ref: string): Promise<boolean>` — `merge-base --is-ancestor ref refs/heads/<branch>`.
  - `deleteRemote(branch: string, token?: string): Promise<void>` — push `:refs/heads/<branch>` (same auth as `push`).
  - `dispatch(payload: object): Promise<void>` — through `gh`: `POST repos/<repo>/dispatches` `{ event_type: "factory-ticket", client_payload: payload }`.
- Produces (`src/prompt.ts`): `type PromptExtra = { spec?: { identifier: string; title: string; description: string }; notes?: string; mergeFirst?: string }`; `buildPrompt(kind, ticket, messages, appUserId, extra?: PromptExtra)`; `buildPlanPrompt(spec: Ticket, wave: { ticket: Ticket; triaged: boolean }[], appUserId: string): string`; `buildMergePrompt(items: { branch: string; message: string }[], into: string): string`.
- Produces (`src/spec-text.ts`, pure):
  - `mergeMessage(t: { id: string; identifier: string; title: string }): string` — `Merge ${identifier}: ${title}\n\nFactory-Ticket: ${id}`.
  - `type OutcomeKind = "built" | "question" | "failed" | "not merged"`; `outcomeComment(kind: OutcomeKind, text: string): string` — `**Factory: ${kind}**\n\n${text}`; `latestOutcome(comments: Ticket["comments"], appUserId: string): { kind: OutcomeKind; text: string } | null` — newest app-authored comment starting with `**Factory: ` and a known kind.
  - `notesComment(text: string): string` — `**Factory: wave notes**\n\n${text}`; `notesText(body: string): string | null`.

- [ ] **Step 1: Write the failing tests.**
  - `test/watch.test.ts`: the limit aborts the signal; `isStopped` resolving `true` aborts and `wasStopped()` is `true`; progress after 9 minutes posts an ephemeral thought `"ABC-2: Still working (9 minutes)."` with `progressPrefix: "ABC-2: "`.
  - `test/spec-text.test.ts`: `mergeMessage` exact string; `latestOutcome` picks the newer of two app comments, ignores a person's `**Factory: built**` comment and unknown kinds; `notesText(notesComment("x")) === "x"`.
  - `test/git.test.ts` (real temp repo, as the file's existing `createGit` tests do): `merge` of a non-conflicting branch returns `true` and `trailers` then returns the id from a `mergeMessage`; a conflicting merge returns `false` and leaves `into` unchanged and no worktree behind (`git worktree list` has one entry); `contains` true/false; `prepareBranch({ branch: "t", continueFrom: false, openPr: null }, "spec")` starts at `origin/spec`'s commit.
  - `test/prompt.test.ts`: implement prompt has `"No spec."`, `"No wave notes."`, `"Nothing."` by default; with `extra` it carries the spec title/description, notes and the merge-first branch verbatim (reuse the hostile-text test for each); triage prompt carries the spec too; `buildPlanPrompt` lists each ticket's identifier and marks an untriaged one with `(not triaged yet)`; `buildMergePrompt` lists each `branch` and its exact `message` in order; none of the four starts with `/` except implement.
  - `test/run.test.ts`: unchanged, must still pass.
- [ ] **Step 2: Run** `npm test` — expect FAIL on the new tests only.
- [ ] **Step 3: Write the prompts.**
  - `implement.md` and `triage.md` gain, inside the data block: `SPEC` (`{{SPEC}}`: identifier, title, description, or `No spec.`) and, in implement only, `WAVE NOTES` (`{{WAVE_NOTES}}`) and `BEFORE YOU START` (`{{MERGE_FIRST}}`, or `Nothing.`). Rules gained by implement: "The ticket (or its agent brief) is the work. The spec is context: do not build other parts of it." / "Wave notes are binding where they fix a name or say which ticket adds what." / "If BEFORE YOU START names a branch, first run `git merge <that branch>`, resolve every conflict, and commit, before your own work."
  - `plan.md`: rules (no person available; do not change the product; anything written is thrown away; no Linear, push or PR; the data/rules boundary sentence), task ("these tickets are built at the same time by agents that cannot see each other's work; write notes that fix the names they must agree on, the files or modules more than one will touch, and which ticket adds what; hold a ticket back only when two would collide badly, never all of them; tickets marked `(not triaged yet)` may be dropped, so no other ticket may rely on something only they add"), `SPEC`, `TICKETS` (per ticket: identifier, title, description, agent brief if any), RESULT FORMAT `<result>{"notes": "...", "holdBack": [{"identifier": "...", "reason": "..."}]}</result>`.
  - `merge.md`: rules (as plan's, but: you are on branch `{{INTO}}`; for each item in order run exactly `git merge --no-ff -m "<message>" <branch>` with the given message, resolve conflicts keeping both tickets' intent, commit; then run the repo's checks (its docs say which) and fix only what the merging broke, in separate commits; if an item cannot be merged, `git merge --abort` it and continue with the next), `ITEMS`, RESULT FORMAT `<result>{"unmergedReason": "..."}</result>` (empty string when all merged).
- [ ] **Step 4: Implement** `src/watch.ts`, the `runTicket` switch to it, `implement` opts, the git methods, `PromptExtra` and the two prompt builders, `src/spec-text.ts`.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — expect PASS.
- [ ] **Step 6: Commit** `refactor: shared watch; feat: branch bases, git merges and spec prompts`.

---

### Task 6: The start and build roles

**Files:**
- Create: `src/spec-start.ts`, `src/spec-build.ts`, `src/spec-finish.ts`, `test/spec-fakes.ts`, `test/spec-start.test.ts`, `test/spec-build.test.ts`, `test/spec-finish.test.ts`
- Modify: `src/run.ts` (`payloadSchema`, `runStateSchema`, `cleanup`)

**Interfaces:**
- Consumes: Task 2 reads, `planWave`/`MAX_WAVE` (Task 3), `createWatch`, `implement` opts, git methods, prompt builders, `spec-text` (Task 5), `triage`, `runTicket`, `chooseBranch`, `pickStates`, `checkConditions`, `sameRepo`.
- Produces (`src/run.ts`):
  - `payloadSchema` gains `spec: z.object({ priorStateId: z.string(), setAside: z.array(z.string()) }).optional()`; `type Payload = z.infer<typeof payloadSchema>`; `type SpecCarry = { priorStateId: string; setAside: string[] }`.
  - `runStateSchema` gains `quiet: z.boolean().optional()`; `cleanup` with `quiet: true` restores state only and posts nothing.
- Produces (`src/spec-start.ts`):
  - `type WaveEntry = { issueId: string; identifier: string; notesCommentId: string | null }`
  - `type StartResult = { mode: "ticket"; result: Awaited<ReturnType<typeof runTicket>> } | { mode: "wave"; wave: WaveEntry[]; spec: SpecCarry } | { mode: "ended"; result: "done" | "stuck" | "stopped" | "failed" | "skipped" }`
  - `type SpecDeps = RunDeps & { runPlan(a: AgentInput): Promise<z.infer<typeof planSchema>>; runMerge(a: AgentInput): Promise<z.infer<typeof mergeSchema>>; defaultBranch: string }`
  - `planSchema = z.object({ notes: z.string().min(1), holdBack: z.array(z.object({ identifier: z.string(), reason: z.string() })) })`; `PLAN_BRANCH = "factory-plan"`; `PLAN_TIMEOUT_MS = 30 * 60_000`
  - `startRun(payload: Payload, deps: SpecDeps): Promise<StartResult>`
- Produces (`src/spec-build.ts`):
  - `type BuildOutcome = { issueId: string; kind: "built" | "set-aside" | "stopped"; priorStateId: string }`
  - `buildTicket(payload: Payload, entry: WaveEntry, deps: SpecDeps & { outcome: { write(o: BuildOutcome): void } }): Promise<BuildOutcome>`
- Produces (`src/spec-finish.ts`):
  - `type Finish = { kind: "done" } | { kind: "stuck"; graph: Graph } | { kind: "stopped" } | { kind: "failed"; reason: string }`
  - `finishSpec(f: Finish, ctx: { spec: Ticket; specBranch: string; choice: ReturnType<typeof chooseBranch>; carry: SpecCarry; me: string; state: RunState }, deps: SpecDeps): Promise<"done" | "stuck" | "stopped" | "failed">`
  - `prBody(spec: Ticket, built: { identifier: string; title: string; summary: string }[]): string` — `Implements ${spec.identifier}: ${spec.title}.`, then per ticket `## ${identifier}: ${title}\n\n${summary}`, then `Closes ${[spec, ...tickets].map(identifier).join(", ")}`.

`startRun` steps (in this order):
1. Read `me`, the issue, its children. No open child → `payload.spec` ? `ended/skipped` : `{ mode: "ticket", result: await runTicket(payload, deps) }`.
2. Session stopped after `requestedAt` (reuse `runTicket`'s rule) → remove delegate, closing "Stopped…" response, `ended/stopped`.
3. Fresh (`!payload.spec`): `checkConditions`, `sameRepo`, `leftStartedAfter` as `runTicket` does → `ended/skipped` with no writes. Continuation: the spec must be delegated to `me` and its state the team's In Progress, else `ended/skipped` with no writes.
4. `carry` = `payload.spec ?? { priorStateId: issue.state.id, setAside: [] }`. Spec branch: `choice = chooseBranch(issue.branchName, git.lookBranch)`; `prepareBranch(choice)`; if `choice.continueFrom`, merge `refs/remotes/origin/<default>` into it; on `false` run the merger agent with that single item, then `contains`; still not contained → finish `failed` "The default branch could not be merged into the spec branch." Push the spec branch.
5. `merged = trailers(specBranch)`; `ours` = started, unmerged children whose `latestOutcome` (via `getTicket`) is `built`; `graph = planWave(children, { merged, setAside: new Set(carry.setAside), ours })`.
6. Fresh and `graph.done` and `choice.openPr !== null` → response pointing to the PR (`https://github.com/<repo>/pull/<n>`), `ended/done`, no state change.
7. Write run-state `{ issueId: spec, sessionId, todoStateId: carry.priorStateId, inProgressStateId, reported: false }`. Fresh: 👀, spec → In Progress, run link, thought `"Building the spec."` (best-effort except the state move, as in `runTicket`).
8. `graph.done` → finish `done`; empty `graph.wave` → finish `stuck` with `graph`.
9. Two or more in the wave: run the planner on `PLAN_BRANCH` (thrown away like `TRIAGE_BRANCH`), apply `holdBack` (keep at least the first ticket), post `notesComment` on the spec → `notesCommentId`. **[call]** A planner error, timeout or malformed result logs `planning` and the wave goes on without notes or hold-backs.
10. Thought `` `Building ${identifiers.join(", ")}.` ``; return `{ mode: "wave", wave, spec: carry }`.

`buildTicket` steps:
1. Read `me`, the spec (via `payload.issueId`), the ticket, the session. Spec stopped (not delegated to `me`, not In Progress, or session stopped after `requestedAt`) → `stopped`, no writes.
2. `priorStateId` = ticket's state, or the team's first `unstarted` state when the ticket is already `started` (a retry of a built ticket).
3. Write run-state `{ …, issueId: ticket, sessionId, todoStateId: priorStateId, quiet: true }`; ticket → In Progress.
4. `isStopped` = spec stopped (as above) or ticket no longer In Progress. `kit` from `createWatch` with `progressPrefix: "<IDENTIFIER>: "`.
5. No `ready-for-agent` → `triage`; an `Outcome` ends here. Otherwise `implement(…, { base: specBranch, extra: { spec, notes, mergeFirst } })`, where `notes` = `notesText` of `getComment(entry.notesCommentId)` when its author is `me`.
6. Decide with `decideOutcome`. Push the ticket branch whenever it has new commits. `done` → comment `outcomeComment("built", summary)`, kind `built` (ticket stays In Progress). `blocked`/`needs-info`/`human`/`wontfix` → comment `question` with the question/reason/explanation, restore, `set-aside`. `failed` → comment `failed` with the reason, restore, `set-aside`. `stopped` → restore, `stopped`.
7. `outcome.write(...)`; run-state `reported: true`.

`finishSpec`:
- `done`: App token as in `runTicket`; PR create (or update when `choice.openPr`), title = spec title, body = `prBody` with each merged ticket's `built` summary; every merged ticket and the spec → In Review (only if still In Progress, `leaveInProgress` rule); response with the summary line and PR URL. A PR failure → `failed` as in `runTicket`.
- `stuck`: elicitation listing, per set-aside ticket, `` `${identifier} (${kind}): ${text}` `` from `latestOutcome`; then `Busy elsewhere: …` and `Waiting: …` lines when non-empty; then `Reply to continue the spec.` Spec → `carry.priorStateId` (only if still In Progress). Delegate stays.
- `stopped`: spec → prior state if still In Progress, remove the delegate, then the closing `"Stopped. To start again, delegate this spec to me again."`.
- `failed`: error activity `[reason, `Run: ${runUrl}`, "Reply to try again."]`, spec → prior state.
- Every branch writes run-state `reported: true` last.

- [ ] **Step 1: Write `test/spec-fakes.ts`**, a `specWorld()` in `test/run.test.ts`'s style (records writes as strings; a spec `SPEC-1` with children; fake git holding branches, trailers and merge results; fake agents; captured outcome).
- [ ] **Step 2: Write the failing tests.**
  - `test/spec-start.test.ts`:
    - `"no open sub-issues: today's ticket run"` (calls match a plain `runTicket` start).
    - `"fresh spec: In Progress, spec branch pushed, first wave of ready tickets"`.
    - `"fresh dispatch for a spec already In Progress: skipped, no writes"`.
    - `"continuation for a spec no longer In Progress: skipped, no writes"`.
    - `"fresh run ignores old set-aside; a continuation honors it"`.
    - `"default branch conflict: merger agent; still not contained: failed, spec restored"`.
    - `"two-ticket wave: planner notes posted on the spec, hold-back applied, at least one kept"`.
    - `"planner throws: wave goes on without notes"`.
    - `"all merged and PR open: response with the PR link, no state change"`.
    - `"nothing ready: stuck elicitation lists busy and waiting tickets, spec restored"`.
    - `"outputs hold ids only"`: a child titled with the hostile string from `test/prompt.test.ts`; `JSON.stringify(result)` contains no part of it and matches `/^[\w\-":,{}\[\]. ]*$/`.
  - `test/spec-build.test.ts`:
    - `"ready ticket: branch from the spec branch, built comment, stays In Progress, outcome built"`.
    - `"untriaged ticket: triage first; needs-info: question comment, restored, set-aside"`.
    - `"retry of an existing ticket branch: spec tip merged in; conflict: prompt says merge first"`.
    - `"retry of a built ticket that is In Progress: prior state is the team's first unstarted state"`.
    - `"stop on the spec during the build: partial commits pushed, restored, stopped"`.
    - `"spec already stopped: stopped, no writes"`.
    - `"outcome file holds ids and a fixed kind only"` (hostile title as above).
  - `test/spec-finish.test.ts`: `prBody` exact text for two tickets; `done` → In Review for spec and merged tickets, response with PR URL; `stuck` message lines; `stopped` removes the delegate before the closing message.
- [ ] **Step 3: Run** `node --import tsx --test test/spec-start.test.ts test/spec-build.test.ts test/spec-finish.test.ts` — expect FAIL.
- [ ] **Step 4: Implement** `payloadSchema`/`runStateSchema`/`cleanup` changes, `src/spec-finish.ts`, `src/spec-start.ts`, `src/spec-build.ts`.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — expect PASS.
- [ ] **Step 6: Commit** `feat: spec start and build roles`.

---

### Task 7: The merge role

**Files:**
- Create: `src/spec-merge.ts`, `test/spec-merge.test.ts`

**Interfaces:**
- Consumes: `SpecDeps`, `WaveEntry`, `BuildOutcome`, `finishSpec`, `planWave`, git methods, `buildMergePrompt`, `mergeMessage`, `outcomeComment`.
- Produces:
  - `mergeSchema = z.object({ unmergedReason: z.string() })`; `MERGE_TIMEOUT_MS = 60 * 60_000`
  - `mergeWave(payload: Payload, wave: WaveEntry[], carry: SpecCarry, outcomes: BuildOutcome[], deps: SpecDeps): Promise<"wave" | "done" | "stuck" | "stopped" | "failed">`

Steps:
1. Read `me`, spec, session, children; spec branch via `chooseBranch`; `track` the spec branch and every built ticket's branch. Write run-state for the spec (`todoStateId: carry.priorStateId`).
2. Spec stopped → restore every `built` ticket to its `priorStateId`, finish `stopped`. No merge, no dispatch.
3. A wave entry with no outcome → comment `outcomeComment("failed", "The builder job ended without a result.")`, set aside. `set-aside` outcomes → set aside. `stopped` outcomes while the spec is not stopped (a person moved that one ticket) → set aside, no comment.
4. One built ticket → `git.merge(specBranch, ticketBranch, mergeMessage(t))`. Two or more → merger agent on the spec branch with items in `sortOrder` (`MERGE_TIMEOUT_MS`). An agent error is logged; what it merged still counts.
5. `merged = trailers(specBranch)`. Each built ticket not merged → comment `not merged` (the agent's `unmergedReason`, or `"Its branch could not be merged into the spec branch."` for a one-ticket wave), restore to `priorStateId`, set aside.
6. Push the spec branch; delete the merged tickets' remote branches (best-effort).
7. `planWave` with the new set-aside. `done` → finish `done`; empty wave → finish `stuck`; otherwise thought `` `Merged ${merged identifiers}. Next: ${next identifiers}.` `` and `git.dispatch({ issueId, issueIdentifier, sessionId, requestedAt, spec: { priorStateId, setAside } })` (the original `requestedAt`), return `"wave"`.

- [ ] **Step 1: Write the failing tests** (`specWorld()` from Task 6):
  - `"one built ticket: plain merge, pushed, branch deleted, next wave dispatched with the original requestedAt"`.
  - `"two built tickets: merger agent with items in sortOrder and exact messages"`.
  - `"not merged: comment, restored to its prior state, set aside, dependents not dispatched"`.
  - `"set-aside carried to the next dispatch"`: a `set-aside` outcome's id appears in the dispatched `spec.setAside`.
  - `"missing outcome: failed comment, set aside"`.
  - `"one ticket stopped by a person, spec running: set aside, the rest merged"`.
  - `"last wave: done finishes with the PR, no dispatch"`.
  - `"stop: built tickets restored, no merge, no PR, no dispatch, delegate removed before the closing message"`.
  - `"dispatch payload holds ids only"` (hostile titles).
- [ ] **Step 2: Run** `node --import tsx --test test/spec-merge.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** `src/spec-merge.ts`.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — expect PASS.
- [ ] **Step 5: Commit** `feat: spec merge role`.

---

### Task 8: Entry points and the workflow

**Files:**
- Create: `.github/actions/setup/action.yml`
- Modify: `src/main.ts`, `src/cleanup.ts`, `.github/workflows/factory.yml`

**Interfaces:**
- Consumes: `startRun`, `buildTicket`, `mergeWave`, `planSchema`, `mergeSchema`, `PLAN_TIMEOUT_MS`, `MERGE_TIMEOUT_MS`.
- Produces: `src/main.ts` reads `FACTORY_ROLE` (`start` default, `build`, `merge`).
  - `start`: writes `mode`, `wave` (JSON array of `WaveEntry`) and `spec` (JSON `SpecCarry`) to `$GITHUB_OUTPUT`; logs `Result: <mode or result>`; exits 1 only for `failed`.
  - `build`: reads `TICKET` (JSON `WaveEntry`) and `SPEC`; writes the outcome to `$RUNNER_TEMP/outcome.json` (renamed into place, as run-state is); exits 0 for every outcome.
  - `merge`: reads `WAVE`, `SPEC`, and every `*.json` in `OUTCOMES_DIR` (each parsed with a zod `BuildOutcome` schema; an unreadable file is ignored and its ticket counts as missing).
  - `runPlan`/`runMerge` use `runSandboxed` with their schemas and limits.

Workflow (`factory.yml`):
- Keep `concurrency` per issue; add `queue: max` if Task 1 item 4 passed.
- `.github/actions/setup/action.yml` (composite): every step of today's job between the two checkouts and the run step (Node 24, record `FACTORY_NODE_BIN`, `npm ci` in `factory/`, Claude Code and pnpm, target Node from `.nvmrc`, bubblewrap, AppArmor, git identity). Jobs call it with `uses: ./factory/.github/actions/setup` after both checkouts.
- `start` (today's `ticket` job renamed, `timeout-minutes: 180`, run step 170): `outputs: mode, wave, spec` from the run step's id; env adds `FACTORY_ROLE: start`; cleanup and log upload as today.
- `build`: `needs: start`, `if: needs.start.outputs.mode == 'wave'`, `name: build ${{ matrix.ticket.identifier }}`, `strategy: { fail-fast: false, max-parallel: 5, matrix: { ticket: ${{ fromJSON(needs.start.outputs.wave) }} } }`, `timeout-minutes: 180`, run step 170 with `FACTORY_ROLE: build`, `TICKET: ${{ toJSON(matrix.ticket) }}`, `SPEC: ${{ needs.start.outputs.spec }}`; then `actions/upload-artifact` (pinned as the existing one) `name: outcome-${{ matrix.ticket.issueId }}`, `path: ${{ runner.temp }}/outcome.json`, `if: always()`; cleanup on failure; agent log artifact named `agent-log-${{ matrix.ticket.issueId }}` (private repos only).
- `merge`: `needs: [start, build]`, `if: always() && needs.start.result == 'success' && needs.start.outputs.mode == 'wave'`, `timeout-minutes: 90`, `actions/download-artifact` (pin by SHA like the others) `pattern: outcome-*`, `merge-multiple: true`, `path: ${{ runner.temp }}/outcomes`; run step 80 with `FACTORY_ROLE: merge`, `WAVE: ${{ needs.start.outputs.wave }}`, `SPEC: ${{ needs.start.outputs.spec }}`, `OUTCOMES_DIR`; cleanup on failure; agent log `agent-log-merge`.
- Every new step's `env` holds only secrets, ids, paths and `PAYLOAD` (unchanged).

- [ ] **Step 1: Implement** the role switch in `main.ts` and `cleanup.ts` (cleanup reads the role's run-state as today; `quiet` is in the file).
- [ ] **Step 2: Write the composite action and the jobs.**
- [ ] **Step 3: Verify.** `npm test && npm run typecheck` — PASS. `actionlint` — only the known `job.workflow_repository` / `job.workflow_sha` complaints. `npx wrangler deploy --dry-run` — bundles (worker untouched by `node:` imports).
- [ ] **Step 4: Commit** `feat: spec waves in the reusable workflow`.

---

### Task 9: Docs and proof on real tickets

**Files:**
- Modify: `docs/setup.md`, `docs/verify-first.md`, `CLAUDE.md` (Architecture: the three jobs and the spec roles, in its existing terse style), `docs/superpowers/specs/2026-12-01-linear-implement-design.md` and `2026-12-02-triage-design.md` (one-line pointers to the spec design)

- [ ] **Step 1: Docs.** `setup.md` "Try it": delegating an issue with sub-issues builds the spec; "What happens": the spec rows from the design's table, in plain words; note that a private repo's concurrent-job limit caps parallel builders. If Task 1 item 4 failed, add to Known issues: a second dispatch while a wave is pending can cancel the pending wave.
- [ ] **Step 2: Prove on `sandcastle-dummy`**, caller pointed at `factory.yml@spec-implement`, worker deployed from this branch (`npx wrangler deploy`, with Amit's go-ahead). A spec with four sub-issues: `A`; `B` and `C` blocked by `A`, touching the same file; `D` blocked by `B` and `C`; `C` without `ready-for-agent`. Record each row in `docs/verify-first.md` under `## Spec waves`, with run links:
  - waves `A`, then `B`+`C` (planner notes on the spec, two builder jobs in parallel), then `D`; one PR closing all five; In Review;
  - the `B`/`C` conflict resolved by the merger agent; the spec branch has four `Factory-Ticket` trailers;
  - `inverseRelations` returned the blockers set in Linear's UI;
  - a second spec where one ticket's description asks a question the agent cannot settle: the others are built, one elicitation, then a reply finishes it;
  - a stop during a wave: every builder aborted, no PR, no further wave;
  - delegating `D` alone while the spec runs is refused with the spec sentence;
  - the public logs, job outputs and artifacts searched for ticket text: none.
- [ ] **Step 3: Commit** `docs: spec waves setup and proof`.
