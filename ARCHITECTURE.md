# Architecture

An Order delegated to **Hopper** (the Foreman) in Linear moves across processes that share only Linear and git as their source of truth:

```text
          ┌───────────────────────────────────────────────────┐
          │  Linear                                           │
          │  Owner delegates, mentions or replies to @Hopper  │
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
│  [implement] ⇄ [review] (≤3)    │   │  build (xN): [triage] ->        │
│     │                           │   │    [impl] ⇄ [review]            │
│     │                           │   │     │                           │
│     ▼                           │   │     ▼                           │
│  [pr] → Pull Request → In Review│   │  merge: [merge] -> loop /       │
│                                 │   │    [pr] -> 1 PR                 │
└─────────────────────────────────┘   └─────────────────────────────────┘

┌───────────────────────────────────────────────────────────────────────┐
│  [station] = src/stations/{triage,implement,review,pr,plan,merge}.ts  │
│  One bwrap sandbox per job (Claude token only), installed once;       │
│  each station: pure input -> typed output.                            │
└───────────────────────────────────────────────────────────────────────┘
```

## Layers

1. **Worker** (`src/worker.ts`, Cloudflare). Receives signed `AgentSessionEvent` webhooks from Linear, looks the Order up, delegates it to the app when a new session (an @mention) finds no delegate, checks conditions (`src/conditions.ts`), and sends `repository_dispatch` `factory-run` to the target repository within Linear's 5-second budget. The payload carries IDs only.
2. **Reusable workflow** (`.github/workflows/run.yml`). Runs in the **target** repository, called by a copy of `templates/factory.yml` at `.github/workflows/factory.yml` (this repository's own copy lives at `.github/workflows/factory.yml` calling `./.github/workflows/run.yml`). Checks out the target and this repository side by side and runs `src/main.ts`; `src/cleanup.ts` runs last on failure or cancellation.
3. **Foreman** (`src/foreman.ts`). Owns shared runtime state (`Payload`, `RunState`, Linear bindings, stop-watch helpers, `cleanup`) and `startOrder()` / `selectLine()`, routing incoming Orders onto a Production Line:
   - **Tier 1 (Structure & continuation):** `payload.spec` or open sub-issues -> `ship-spec`; otherwise falls through (`ship-ticket` today).
   - **Tier 2 (Explicit Line label — seam):** Optional Line labels (`research`, `plan`) select their Line directly (`design` is a Decision Gate switch inside `ship-ticket`, not a Line).
   - **Tier 3 (Intent classification — seam):** Reached only on a brand-new, unlabeled single issue once non-ship single-issue Lines exist.
4. **Lines & Stations** (`src/lines/`, `src/stations/`). Each Station runs Claude Code inside the job's Sandcastle `bwrap()` sandbox with its own prompt, model, timeout, and Zod output schema, never touching Linear directly as an agent:
   - **`ship-ticket`** (`src/lines/ship-ticket.ts`): runs in `start` as `src/stations/triage.ts` (`prompts/triage.md`, skipped only when the latest app triage comment is `## Agent Brief` and the Ticket lacks `design`), then `src/stations/implement.ts` (`prompts/implement.md`) and `src/stations/review.ts` (`prompts/review.md`) in the review loop, then `src/stations/pr.ts` (`prompts/pr.md`) writes the PR's title and judgement parts, and code assembles the body (`src/pr-body.ts`), pushes and opens the PR.
   - **The review loop** (`src/lines/review-loop.ts`, `buildAndReview()`): the Line-level implement ⇄ review loop both Lines call. After implement, a read-only reviewer looks at the diff from the merge-base; blocking findings get a fix round and a re-review of what it added, up to three reviews. Each Run has a 330-minute step budget (`STEP_BUDGET_MS`), which sits 10 minutes inside `run.yml`'s 340-minute step timeout because it counts from Line start, not step start: a review or fix round starts only while the budget leaves room for it and the 20 minutes kept for the PR writer, and the PR writer gets at most what is left. Whatever the review ends with (passed, still open, or not run) goes into the PR body and the Linear closing.
   - **`ship-spec`** (`src/lines/ship-spec/`): runs waves of three jobs in `run.yml`—`start` (`start.ts`) syncs the default branch, computes ready Tickets (`graph.ts`, at most 5), and for two or more runs `src/stations/plan.ts` (`prompts/plan.md`); `build` (`build.ts`) runs one runner per Ticket (`triage` -> the review loop on a branch cut from the spec branch); `merge` (`merge.ts`) merges built Tickets into the spec branch (using `src/stations/merge.ts` / `prompts/merge.md` for two or more, which also reports the checks it ran), then dispatches the next Wave (`factory-run`) or finishes via `finish.ts`, where `src/stations/pr.ts` writes the one PR over the whole spec branch.

## Cross-File Seams

- **Conditions run twice.** `src/conditions.ts` runs in the Worker and again at the start of a Line, because Orders change between dispatch and start, and anyone with repository write access can send `repository_dispatch`.
- **Order state is the lock.** A Run moves the Ticket or Spec from the state it had (Todo, Backlog, Triage, or In Review) to In Progress, and restores that state unless it delivers. In Review is a start state because only a finished Run moves an Order there, so no Run holds it; every other started state is refused. `pickStates()` finds In Review by name, and `checkConditions()` takes the Order's state and team states so the Worker and each Line apply one rule. `requestedAt` (the webhook's timestamp) is compared against later moves, stops, and dismissals, since Linear Sessions are reused across Runs; a move into In Review counts as a Run's end, so a request queued behind a Run that delivered is skipped.
- **Runs vs. Stations.** An Owner action starts a Run; everything the Factory does unattended stays in that Run until it delivers or hits a Decision Gate. Each Station is a function in `src/stations/` and a collapsible section in the Actions log.
- **`run-state.json`** in `RUNNER_TEMP` is how the active Line tells `src/cleanup.ts` what to restore. It is written before moving the Order to In Progress, and `reported` becomes `true` only after the final Linear writes.
- **Specs.** Jobs share IDs only, through job outputs, dispatch payloads, and `outcome-<id>.json` artifacts; planner wave notes and builder summaries travel as Linear comments (`src/lines/ship-spec/text.ts`). The review outcome and checks travel in each Ticket's built comment, after the summary (`withRecord()` / `splitRecord()`), to the spec PR. "Merged" is the `Factory-Ticket` trailer on the spec branch, never Linear state. The Spec's state locks the Spec Run; each Ticket's state locks its builder. `merge` runs whatever the builders did, and on a GitHub cancel only restores.
- **Order matters on stop.** The Foreman removes itself as `delegate` before posting a stop/handoff closing message, because Linear holds replies written during a Run and delivers them when that closing message arrives.
- **One voice.** Fixed text a person reads in Linear lives in `src/voice.ts` (no `node:` imports: the Worker uses it); the persona every person-facing prompt carries is `prompts/persona.md`.
- **One sandbox per job.** `src/sandbox.ts` holds the job's `JobSandbox`; `main.ts` binds it to sandcastle's `createSandbox()` and hands the Lines `runTriage`, `runImplement`, `runReview`, `runPr`, `runPlan` and `runMerge` through `stationsIn()`, so Lines and Stations never import sandcastle. Its worktree holds the branch it is on until the job ends, so the host cannot reset that branch meanwhile. The first agent call creates the sandbox on its own branch and runs the setup hook (the package install) once; a job that never reaches an agent creates none. Each later station first resets the worktree (`git reset --hard`, `git clean -fd`, keeping the ignored `node_modules`), clears agent config an earlier station could have left (`~/.claude` settings, hooks, commands, agents, plugins and skills, `~/.claude.json`, and ignored files under the repo's `.claude/`, `.mcp.json` and `CLAUDE.local.md`), checks out its branch and fails with a `SafeError` unless `git status` is clean and `HEAD` is that branch. The host's `prepareBranch` still runs before each station: the ticket branch is checked out nowhere while triage runs. `Sandbox.run()` returns stdout only, so `src/result.ts` reads the `<result>` tag as sandcastle's `run()` did, with the same three fixed `StructuredOutputError` messages. `withSandbox()` closes the sandbox when the role ends, however it ends; a close error is logged by step and class only, and a kept dirty worktree by a fixed line. The log gets `<step> took <n>s` for creating, each station, switching and closing. While the sandbox is open, `quietOnShutdown()` (`src/mute.ts`) silences output on exit or a signal, because sandcastle then prints the worktree path, which holds the branch name.
- **Progress goes to the Session, never the log.** `src/progress.ts` is the job's one `Progress`, made in `main.ts` and handed to the Lines in their deps; all its Linear calls are in `src/agent-session.ts`. It owns four things. The **checklist** (`agentSessionUpdate` `plan`, the whole array on every change): `ship-ticket` sets Triage, Implement (the review loop included), Push, Pull request (from the PR writer on), and a spec shows plan, build and merge for each wave, then Pull request. A skipped step, and every step left when a Run ends early, reads `canceled`. Only a spec's `start` and `merge` jobs write it, because builders run in parallel and whole-array writes would race; `merge` sets the build step from the `outcome-<id>.json` files, and earlier waves (numbered by `wave` in the dispatch payload's `spec`) read as done. The **live line**: sandcastle's `logging.onAgentStreamEvent` hands each raw stream-json line to `progress.live()`, which reads the latest tool call and posts one ephemeral `action` (a fixed phrase from `LIVE` in `src/voice.ts`, and the path, command or query, redacted with the values in `src/secrets.ts`, then capped at 200 characters), at most one per 20 seconds: the first event of a quiet window posts at once, and later ones wait for the window's end, the latest winning; one still waiting when the agent ends is dropped. **Milestones**: each station ends with a plain `response` (`TRIAGED_IMPLEMENTING`, `IMPLEMENTED`, `building()`, `mergedNext()`, a builder's `BUILT_FOR_WAVE` / `SET_ASIDE_FOR_WAVE`, or the closing message), because Linear holds a reply typed while the agent's turn is open and a `thought` or `action` keeps it open; the next progress line reopens it. **Check-ins**: `createWatch` calls `progress.checkIn()` every minute, which posts an ephemeral `stillWorking()` thought once nothing (the live line included) was posted for 20 minutes, so a Session never reaches Linear's 30-minute stale mark. The session's `summary` is the Order's title, and the PR becomes a `Pull request` link when it opens, beside `Run`. The posts a Line awaits (checklist, milestones, links, summary) share one queue, so they land in order; the live line and check-ins are never awaited and stay out of it, so a slow one holds nothing up. Every call is best-effort: a failure never reaches the Run; awaited ones are logged by step name at once, and the live line's and check-ins' (which can fire inside `muted()`) when the station ends. A spec builder prefixes its ticket's identifier.
- **Diagnostics go to the Session, never the log.** The Actions log can be public, so it keeps step names and error classes only; the Linear Session already holds the ticket text and is private to the workspace. What an agent is doing reaches the Session as the live line above, and nothing posts a permanent list of tools. When `extractResult()` throws, `src/sandbox.ts` hands `resultEvidence()` (the text the nearest `<result>` enclosed, or the output when there is none) to the Session as a thought, cut to a fixed length; the `StructuredOutputError` itself still carries no agent output. Everything posted first has the values in `src/secrets.ts` replaced, on the host. Posts are queued and never change a Run's outcome; one that fails is logged as `posting diagnostics failed: <class>` after the station, outside `muted()`. A spec builder prefixes its ticket's identifier, since builders share the spec's Session.
- **Two Nodes.** Factory scripts always run on Node 24 (`FACTORY_NODE_BIN`); the target's `.nvmrc` version comes first on `PATH` for the sandboxed agent.
