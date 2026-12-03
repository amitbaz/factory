# Factory Architecture: Hopper, Production Lines, and Stations

Status: approved by Amit Baz on 2026-12-03. Items marked **[call]** are proposals; everything else was decided by Amit Baz in conversation or is a documented fact. Builds on [the implement design](2026-12-01-linear-implement-design.md), [the triage design](2026-12-02-triage-design.md), [the spec design](2026-12-02-spec-implement-design.md), and [the triage propose design](2026-12-02-triage-propose-design.md).

## Intent

Before adding new capabilities (automated review, spec breakdown from rough ideas, research spikes, and proactive bug discovery), the factory needs a coherent domain model, persona boundary, and code structure:

1. **Delegate to someone, not something.** Assigning an issue to `factory` felt like addressing a building while its messages spoke in first person (`"I..."`). The factory's representative in Linear becomes a named character—**Hopper** (after Grace Hopper, and a factory's intake hopper)—filling the architectural role of **Foreman**. Code remains persona-neutral so anyone running their own factory can keep `Hopper` or choose another name in Linear.
2. **Separate Production Lines from Stations.** Today `main.ts` enters `spec-start.ts` even for single tickets, `run.ts` mixes shared runtime mechanics with the single-ticket pipeline, and `spec-start.ts` inlines the `plan` and `merge` station definitions. Reshaping `src/` into **Foreman** (`src/foreman.ts`), **Lines** (`src/lines/`), and **Stations** (`src/stations/`) turns each station into a composable unit and makes new lines plug-in additions.
3. **Establish durable vocabulary and documentation boundaries.** Pure domain terms live in `GLOSSARY.md`, system structure and multi-file seams move out of `CLAUDE.md` into `ARCHITECTURE.md`, and `CLAUDE.md` stays lean with sharp context pointers.
4. **Fix workflow and dispatch naming collisions.** Renaming the dispatch event from `factory-ticket` to `factory-run`, moving the reusable workflow to `.github/workflows/run.yml`, and moving the target-repo caller template to `templates/factory.yml` eliminates the self-hosting filename collision (`.github/workflows/factory-ticket.yml`) and reflects runs beyond single tickets.

## What we learned from peers

Research (2026-12-03) across production agentic SDLC systems:

- **Cyrus (`atcyrus`) and Devin — One named representative, routed procedures.** Users delegate to a single named counterpart (`Cyrus`, `Devin`) while staying the accountable human owner in Linear. Behind that single identity, work routes by issue shape or labels into distinct procedures (*Debugger*, *Builder*, *Planner*, *Orchestrator*).
- **Stripe ("Minions" and "Blueprints") — Deterministic skeleton with agentic nodes.** Unattended one-shot sandboxed workers run **Blueprints**: deterministic code that interleaves fixed operations (git, linters, tests, state transitions, capped retries) with isolated LLM passes. Our `Line` + `Station` model follows this exact pattern on GitHub Actions.
- **Factory.ai ("Droids") and Tembo — Proactive sensors plus specialist passes.** Telemetry webhooks and scheduled audits open or enrich Linear issues automatically before handing them to specialist agents. Starting with reactive delegation while separating intake (`Order`) from `Line` keeps this path open without redesign.
- **OpenAI Symphony — Issue tracker as control plane plus workpad memory.** Board states drive execution and structured comments on the ticket hold durable cross-run state, matching our `## Agent Brief`, `## Design Proposal`, and wave-notes comments.
- **StrongDM ("Dark Factory") — Verification over supervision.** Minimizing human touchpoints means interrupting the human only at high-leverage **Decision Gates** (ambiguous intent, non-trivial design, final PR merge) and automating **Quality Gates** inside the run.

## Goals

- Establish `GLOSSARY.md` at the repository root as the single source of domain language, free of implementation details.
- Move the architecture reference out of `CLAUDE.md` into `ARCHITECTURE.md` with a clear visual flow diagram, leaving `CLAUDE.md` with commands, invariants, and context pointers.
- Introduce **Hopper** as the canonical Foreman persona in `docs/setup.md`, `README.md`, and `GLOSSARY.md` while keeping `src/` free of hardcoded persona names.
- Reshape `src/` around `src/foreman.ts`, `src/lines/`, and `src/stations/` with 100% behavioral parity for existing single-ticket and spec runs.
- Rename the reusable workflow to `.github/workflows/run.yml`, the dispatch event to `factory-run`, the caller template to `templates/factory.yml`, and this repository's own caller to `.github/workflows/factory.yml`.

## Non-goals

- Building new Lines (`breakdown`, `research`, `patrol`) or new Stations (`review`) in this change. Each gets its own focused spec and implementation cycle on top of this foundation.
- Implementing an LLM intent-classification call inside `selectLine()` today. With `ship-ticket` and `ship-spec` as the only two active Lines, Tier 1 structure checks decide every run in zero tokens; Tier 2 and Tier 3 are documented extension points on `selectLine()`.
- Proactive triggers (scheduled runs, Sentry/CI webhooks). Reactive delegation in Linear comes first.
- Changing any outcome, comment heading, branch rule, or Linear state transition of `ship-ticket` or `ship-spec`.

## Anti-goals

- Hardcoding `"Hopper"` in `src/` or prompts in a way that breaks workspaces whose Linear app uses another name.
- A generic declarative DSL or config-driven DAG engine for Lines before multiple Lines share an execution topology.
- Moving routing or LLM calls into the Cloudflare Worker (`src/worker.ts`), which must stay under Linear's 5-second webhook timeout and free of repository or Claude secrets.
- Stations calling Linear or GitHub APIs, or knowing which Line invoked them.

## Approaches considered

1. **Code-wired Lines + Single-Workflow Foreman Entry. Picked.** The Cloudflare Worker stays a fast receptionist dispatching `factory-run` to `.github/workflows/factory.yml` -> `run.yml`. Inside `start`, `src/foreman.ts` owns shared runtime state and `selectLine()`, dispatching into plain TypeScript Line modules (`src/lines/`) that compose uniform Station modules (`src/stations/`). Keeps target-repo workflows stable when new Lines are added and matches the different topologies of single-job (`ship-ticket`) vs. wave-matrix (`ship-spec`) runs.
2. **Declarative Line Engine (YAML/Markdown DAG runner).** Dropped: `ship-ticket` (sequential stations in one job) and `ship-spec` (three GitHub Actions jobs passing IDs and git trailers) have genuinely different control flows; a generic interpreter adds leaky abstractions with no third Line yet.
3. **Worker-side routing + one GitHub workflow per Line.** Dropped: squeezes natural-language routing into Linear's 5-second webhook window without repository context and forces target repos to add caller workflows whenever a new Line is created.

## Domain language (`GLOSSARY.md`)

`GLOSSARY.md` at the repository root defines only domain concepts (no file paths, frameworks, or infrastructure):

### Roles

- **Factory**: The automated software engineering plant that turns delegated Orders into verified deliverables (pull requests, specs, or research findings).
  - *Avoid*: Bot, platform, agent
- **Owner**: The person who delegates work to the Foreman and makes decisions at Decision Gates.
  - *Avoid*: User, client, requester
- **Foreman**: The Factory's single representative in the issue tracker (named **Hopper** by default). Receives delegated Orders, selects the Line, coordinates Stations, owns every tracker write, and speaks to the Owner in first person.
  - *Avoid*: Bot, dispatcher, orchestrator

### Floor structure

- **Line** *(full: **Production Line**)*: An end-to-end sequence of Stations and Gates that turns an Order into a specific deliverable (such as shipping a Ticket, shipping a Spec, breaking down an idea, or researching a question).
  - *Avoid*: Workflow, pipeline, mode, procedure
- **Station**: A self-contained specialist unit with one responsibility, one prompt, and a typed result. A Station never contacts the issue tracker or knows which Line invoked it.
  - *Avoid*: Machine, step, droid, minion, pass
- **Run**: One unattended execution started by an Owner action (delegation or reply), continuing across Stations until the Line completes its deliverable or stops at a Decision Gate.
  - *Avoid*: Session
- **Session**: The conversation thread attached to an Order in the issue tracker where the Owner and Foreman exchange progress, questions, and decisions across Runs.
  - *Avoid*: Thread, chat, run
- **Decision Gate**: A point where the Foreman pauses the Run and asks the Owner in the Session (missing information, design proposal, blocked question, or pull request review).
- **Quality Gate**: An automated check inside a Run (test suite, typecheck, merge check, or review Station) that requires no Owner action.

### Work and spec scheduling

- **Order**: Any issue delegated to the Foreman to start or continue a Run.
- **Ticket**: A single actionable issue with no open sub-issues, either standalone or a direct sub-issue of a Spec.
  - *Avoid*: Sub-ticket, task, card, story
- **Spec**: A parent issue with one or more open sub-issues (its Tickets), ordered by blocking links and delivered together as a single pull request.
  - *Avoid*: Epic, parent ticket, project
- **Wave**: One parallel batch of ready Tickets built and merged together while shipping a Spec.
  - *Avoid*: Batch, phase, stage
- **Ready**: A Ticket inside a Spec that is not merged, Done, or Canceled, and whose blockers inside the Spec are merged, Done, or Canceled (and whose blockers outside the Spec are Done or Canceled).
- **Merged**: A Ticket whose changes are recorded on the Spec's integration branch.
- **Busy elsewhere**: An unmerged Ticket inside a Spec that is already In Progress or In Review outside the current Wave; its dependents wait until it is Done or Canceled.
- **Set aside**: A Ticket in a Spec that ended the Run stuck, failed, stopped individually, or unmerged, together with every Ticket that depends on it.

## Architecture (`ARCHITECTURE.md` and `src/`)

### Visual overview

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

### Module layout (`src/`)

1. **Reception (`src/worker.ts`)**
   - Unchanged boundary: web standards only (`webhook.ts`, `conditions.ts`, `agent-session.ts`, `linear.ts`, `github-app.ts`, `safe-error.ts`).
   - `createGitHubApp().dispatch()` in `src/github-app.ts` and wave continuation `dispatch()` in `src/git.ts` emit `event_type: "factory-run"`.

2. **Foreman (`src/foreman.ts`)**
   - Extracted from `src/run.ts` and `src/spec-start.ts`.
   - Exports shared runtime contracts and helpers used across Lines and `src/cleanup.ts`: `payloadSchema`, `Payload`, `SpecCarry`, `runStateSchema`, `RunState`, `bindLinear`, `Linear`, `AgentInput`, `Kit`, `ForemanDeps` **[call]** (the full dependency bag passed from `main.ts`, replacing `RunDeps` / `SpecDeps` split where shared, with Line-specific station runners typed cleanly), `PR_SETTING`, `CI_NOTE`, `workflowNote`, `sessionStopped`, and `leaveInProgress`.
   - Exports `selectLine({ isSpecContinuation, hasOpenChildren }): "ship-ticket" | "ship-spec"` as a pure function with a three-tier routing model:
     - **Tier 1 (Structure & continuation, 0s):** `isSpecContinuation || hasOpenChildren` -> `"ship-spec"`, else falls through. (When multi-turn non-ship Lines are added later, active Line markers on the thread also resolve in Tier 1.)
     - **Tier 2 (Explicit Line labels, 0s — extension seam):** Optional labels such as `research` or `plan` select their Line directly (`design` remains a Gate switch inside `ship-ticket`, not a Line).
     - **Tier 3 (Intent classification — extension seam):** Only reached on a brand-new, unlabeled single issue once a second single-issue Line exists; today Tier 1 resolves every Order to `"ship-spec"` or `"ship-ticket"` with zero LLM calls.
   - Exports `startOrder(payload, deps)` **[call]**, invoked by `src/main.ts` when `FACTORY_ROLE === "start"`:
     - When `payload.spec` is set, calls `selectLine({ isSpecContinuation: true, hasOpenChildren: false })` with zero extra GraphQL queries and delegates straight to `startSpecWave(payload, deps)`.
     - Otherwise, fetches `children = await deps.linear.getChildren(payload.issueId)`, calls `selectLine({ isSpecContinuation: false, hasOpenChildren })`, and delegates to `shipTicket(payload, deps)` (`mode: "ticket"`) or `startSpecWave(payload, deps, children)` (reusing the fetched `children` so `getChildren` is not called twice). Both `shipTicket` and `startSpecWave` remain directly callable in unit tests.

3. **Stations (`src/stations/`)**
   - Every Station module exports its model constant, timeout constant, Zod output schema, and station runner function taking `Kit` + plain data, with zero Linear or GitHub calls:
     - `src/stations/triage.ts` — moved from `src/triage.ts` (`TRIAGE_MODEL`, `TRIAGE_TIMEOUT_MS`, `triageSchema`, `triage()`, plus triage comment helpers `TRIAGE_DISCLAIMER`, `isTriagedReady`, `latestBrief`, `latestProposalOrBrief`).
     - `src/stations/implement.ts` — moved from `src/implement.ts` (`IMPLEMENT_MODEL`, `IMPLEMENT_TIMEOUT_MS`, `implement()`, `Work`). (`resultSchema` stays in `src/outcome.ts` or is re-exported cleanly.)
     - `src/stations/plan.ts` — extracted from `src/spec-start.ts`: `PLAN_BRANCH`, `PLAN_MODEL`, `PLAN_TIMEOUT_MS`, `planSchema`, and `plan(kit, { spec, wave })` wrapping `buildPlanPrompt` + `kit.watch`.
     - `src/stations/merge.ts` — extracted from `src/spec-start.ts` / `src/spec-merge.ts`: `MERGE_MODEL`, `MERGE_TIMEOUT_MS`, `mergeSchema`, and `merge(kit, { items, into })` wrapping `buildMergePrompt` + `kit.watch`.

4. **Production Lines (`src/lines/`)**
   - `src/lines/ship-ticket.ts` — exports `shipTicket(payload, deps)` (renamed from `runTicket` in `src/run.ts`), running `[triage]` -> `[implement]` -> push & PR.
   - `src/lines/ship-spec/`:
     - `start.ts` — wave planning & default-branch sync for `ship-spec` (formerly the spec half of `src/spec-start.ts`, using `src/stations/plan.ts` and `src/stations/merge.ts`).
     - `build.ts` — single-ticket builder inside a wave (formerly `src/spec-build.ts`).
     - `merge.ts` — wave merge & continuation dispatch (formerly `src/spec-merge.ts`, using `src/stations/merge.ts`).
     - `finish.ts` — closing PR or stuck/stopped/failed reporting for a Spec (formerly `src/spec-finish.ts`).
     - `graph.ts` — pure dependency/wave graph logic (formerly `src/graph.ts`).
     - `text.ts` — Spec wave notes & outcome comment formatting/parsing (formerly `src/spec-text.ts`).

5. **Entrypoints (`src/main.ts`, `src/cleanup.ts`)**
   - `src/main.ts` imports stations from `./stations/*.ts`, Foreman entry `startOrder` from `./foreman.ts`, and `ship-spec` `buildTicket` / `mergeWave` from `./lines/ship-spec/*.ts`.
   - `src/cleanup.ts` imports `payloadSchema`, `runStateSchema`, `bindLinear`, and `leaveInProgress` from `./foreman.ts`.
   - Old top-level files (`src/run.ts`, `src/triage.ts`, `src/implement.ts`, `src/graph.ts`, `src/spec-*.ts`) are removed rather than left as dead shims.

### Workflows and templates

- `.github/workflows/run.yml` — renamed from `.github/workflows/factory.yml`. Reusable workflow (`on: workflow_call`) running `start`, `build`, and `merge` jobs.
- `templates/factory.yml` — replaces `examples/factory.yml` (`examples/` directory removed). Target-repo caller workflow listening to `repository_dispatch: types: [factory-run]` and calling `amitbaz/factory/.github/workflows/run.yml@main`.
- `.github/workflows/factory.yml` — replaces `.github/workflows/factory-ticket.yml`. This repository's own caller workflow (`name: Factory`, `types: [factory-run]`, `uses: ./.github/workflows/run.yml`), eliminating the self-hosting filename collision.

## Documentation hierarchy

- **`GLOSSARY.md`** (new, repo root): Pure domain vocabulary from the section above.
- **`ARCHITECTURE.md`** (new, repo root): Houses the visual overview, process/layer breakdown (Worker, Reusable Workflow, Foreman, Lines, Stations), and multi-file seams moved out of `CLAUDE.md`.
- **`CLAUDE.md`** (updated; `AGENTS.md` continues to include `@[CLAUDE.md](CLAUDE.md)`): Keeps Commands, Invariants, Issue Tracker skill note, and concise context pointers under `## Where to look` directing agents to `GLOSSARY.md` (when naming concepts, modules, or prompt terms), `ARCHITECTURE.md` (when modifying routing, Lines, Stations, locks, or multi-file flows), historical design specs, `docs/verify-first.md`, and `docs/setup.md`.
- **`README.md`** (updated): Introduces delegating tickets and specs to **Hopper**, updates the flow diagram to show Foreman + Lines + Stations and `run.yml`, and points to `docs/setup.md`.
- **`docs/setup.md`** (updated):
  - Step 3 pre-fills `oauth.client_name=Hopper` and refers to delegating to `Hopper` throughout ("Try it", "What happens", "Specs"). Notes that code is persona-neutral if an owner prefers another name in Linear.
  - Step 6 copies `templates/factory.yml` to `.github/workflows/factory.yml` (referencing `run.yml@main` and `factory-run`), and replaces the old `implement-ticket.yml` migration callout with a clear upgrade note for existing installs: copy `templates/factory.yml` over `.github/workflows/factory.yml`, redeploy the worker (`npx wrangler deploy`), and optionally rename the Linear app from `factory` to `Hopper` in Linear settings (no token or secret changes required).
- **`docs/agents/issue-tracker.md`** (updated): Updates `.github/workflows/factory-ticket.yml` / `factory` app references to `.github/workflows/factory.yml` / `run.yml` and `Hopper`.

## Invariants and error handling

Every security and operational invariant holds unchanged:

- `src/secrets.ts` remains the first import of `src/main.ts` and `src/cleanup.ts` and strips secrets from `process.env`.
- `src/worker.ts` and its transitive imports remain 100% free of `node:` modules.
- Public Actions logs print only fixed step names and `SafeError` / error class names; Sandcastle output stays muted; agent logs upload only on private repositories.
- Sandboxes receive only `CLAUDE_CODE_OAUTH_TOKEN`, run setup inside `sandbox.onSandboxReady`, keep `captureSessions: false`, and pass prompts inline via `src/prompt.ts`.
- `run-state.json` is written before moving an Order to `In Progress` and marks `reported: true` only after closing Linear writes; `cleanup.ts` restores state on failure or cancellation.
- `delegate` is cleared before posting stop/handoff closing messages so held replies do not start unintended runs.
- `LINEAR_SCOPES` remains unchanged so existing workspace tokens stay valid when renaming the Linear app to `Hopper`.

## Testing and verification

Test files mirror `src/`:

- `test/foreman.test.ts` — tests `selectLine()` routing and shared Foreman helpers (`sessionStopped`, `leaveInProgress`, `workflowNote`), plus `startOrder()` delegation to `ship-ticket` vs. `ship-spec`.
- `test/stations/triage.test.ts`, `test/stations/implement.test.ts`, `test/stations/plan.test.ts`, `test/stations/merge.test.ts` — uniform unit tests for all four Stations (adding direct unit tests for the newly extracted `plan` and `merge` stations).
- `test/lines/ship-ticket.test.ts` — full behavioral suite from `test/run.test.ts`.
- `test/lines/ship-spec/{start,build,merge,finish,graph,text}.test.ts` (and `fakes.ts`) — full behavioral suites from `test/spec-*.test.ts` and `test/graph.test.ts`.
- `test/github-app.test.ts` and `test/git.test.ts` — updated for `event_type: "factory-run"`.
- Remaining plumbing tests (`cleanup`, `conditions`, `linear`, `outcome`, `prompt`, `watch`, `webhook`, `worker`) updated only for import paths.

All four verification commands must pass:
1. `npm test`
2. `npm run typecheck`
3. `npx wrangler deploy --dry-run`
4. `actionlint`

## Follow-up specs (roadmap on this foundation)

Each capability below builds on this foundation in its own spec -> plan -> implementation cycle:

1. **`review` Station on `ship-ticket` and `ship-spec`**: Automated diff review -> bounded fix loop Quality Gate before opening the PR.
2. **`breakdown` Line**: Delegate a rough idea to `@Hopper` -> interactive design Gate -> Hopper creates the Spec sub-tickets and `blocks` links in Linear automatically.
3. **`research` Line**: Delegate an investigative question/spike -> `research` Station explores codebase and options -> posts structured findings and recommendations on the Order without opening a feature PR.
4. **`patrol` Line (horizon)**: Scheduled or telemetry-driven runs that detect bugs or tech debt and file triaged Orders in Linear.
