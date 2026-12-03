# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm test                                                          # all tests
node --import tsx --test test/run.test.ts                         # one file
node --import tsx --test --test-name-pattern "stop" test/run.test.ts   # one test
npm run typecheck
npx wrangler deploy --dry-run                                     # worker still bundles
actionlint                                                        # complains only about job.workflow_repository / job.workflow_sha and concurrency's queue key, which work
```

There is no build step and no linter. TypeScript runs directly through tsx, so local imports carry the `.ts` extension.

`src/main.ts` and `src/cleanup.ts` run on import and need a GitHub runner, so tests cover `src/run.ts` with injected dependencies instead. Merging to `main` is a release: target repos call the reusable workflow at `@main`. The worker is separate and changes only on `npx wrangler deploy`.

## Architecture

A Linear ticket becomes a pull request across three processes that share only Linear as their source of truth:

1. **Worker** (`src/worker.ts`, Cloudflare). Receives signed agent-session webhooks, looks the ticket up, checks conditions, sends `repository_dispatch` `factory-ticket` to the target repo. The payload carries ids only.
2. **Reusable workflow** (`.github/workflows/factory.yml`). Runs in the **target** repo, called by a copy of `examples/factory.yml`. Checks out the target and this repo side by side and runs `src/main.ts`; `src/cleanup.ts` is the last step on failure or cancellation.
3. **Stations**. `src/run.ts` runs them in order, each one Claude Code in sandcastle's `bwrap()` with its own prompt: `src/triage.ts` (`prompts/triage.md`, skipped only when the latest app triage comment is `## Agent Brief` and the ticket lacks the `design` label), then `src/implement.ts` (`prompts/implement.md`). Agents commit and return a result; `src/run.ts` owns the lock, the stop watch, every Linear call, push and PR.

A **spec** (a delegated issue with open sub-issues) runs the same workflow as waves of three jobs: `start` (`src/spec-start.ts`) brings the spec branch up to date, picks the ready tickets (`src/graph.ts`, at most 5) and, for two or more, runs the planner (Sonnet; shared notes, may hold a ticket back); `build` is one job per ticket (`src/spec-build.ts`: triage, then implement, on a branch cut from the spec branch); `merge` (`src/spec-merge.ts`) merges the built tickets into the spec branch, with the merger agent (Opus) for two or more, then dispatches the next wave or ends via `src/spec-finish.ts` with one PR. The orchestrator is code and makes every Linear write.

Seams that take several files to see:

- **Conditions run twice.** `src/conditions.ts` is used by the worker and again by `run.ts`, because tickets change between dispatch and start, and anyone with write access can dispatch.
- **Ticket state is the lock.** A run moves the ticket from the state it was in (Todo, Backlog or Triage) to In Progress. `requestedAt` (the webhook's own time) is compared with later moves, stops and dismissals, since Linear sessions are reused across runs.
- **Stations.** A person's action starts a run; everything the factory does by itself stays in that run. Each station is a function in its own file, called by `runTicket`, and a section of the Actions log.
- **`run-state.json`** in `RUNNER_TEMP` is how `run.ts` tells `cleanup.ts` what to restore. It is written before the ticket moves, and `reported` becomes true only after the final Linear writes.
- **Specs.** Jobs share ids only, through job outputs, dispatch payloads and `outcome-<id>.json` artifacts; planner notes and ticket summaries travel as Linear comments. "Merged" is the `Factory-Ticket` trailer on the spec branch, never Linear state. The spec's state is its run's lock; each ticket's state is its builder's. `merge` runs whatever the builders did, and on a GitHub cancel only restores.
- **Order matters on stop.** The app removes itself as delegate before posting its closing message, because Linear holds replies during a run and delivers them on that message.
- **Two Nodes.** Factory scripts always run on Node 24 (`FACTORY_NODE_BIN`); the target's `.nvmrc` version comes first on `PATH` for the agent.

## Invariants

The target repo can be public and ticket text is untrusted. These hold the trust model together:

- **Logs** carry fixed step names and error class names. Throw `SafeError` for a message that may be logged: fixed text or an HTTP status, with nothing from a ticket, agent, token or response body. Sandcastle's output stays muted because it prints the branch name, which contains the ticket title.
- **Secrets** enter through `src/secrets.ts`, the first import of both entries. It removes them from `process.env`, because sandcastle forwards env keys that a target's `.sandcastle/.env` names.
- **The sandbox** receives the repo and `CLAUDE_CODE_OAUTH_TOKEN`. Install commands belong in `sandbox.onSandboxReady` (a host hook would run the target's scripts beside the secrets). `captureSessions: false` and no output retries close a path that copied files out of the sandbox through symlinks.
- **Prompts** are Markdown in `prompts/`, filled in by `src/prompt.ts` and passed inline. Sandcastle's `promptFile` executes `` !`command` `` text, which a ticket could contain.
- **Child processes** use `execFile` with argument arrays and a minimal env; git runs with `core.hooksPath=/dev/null`; tokens travel in env, outside argv and URLs. In workflows, `${{ }}` values reach scripts through step `env`.
- **Worker code** uses web standards only: anything `worker.ts` imports stays free of `node:` modules.
- **Agent-session calls** to Linear (a developer preview API) live in `src/agent-session.ts`.
- **`LINEAR_SCOPES`** is one constant: requesting a different scope set revokes the app's existing tokens.
- **Anyone can run their own factory**, so `src/` holds no personal ids, repo names or bot names.

## Where to look

- Why something works this way, or before changing behavior: `docs/superpowers/specs/2026-12-01-linear-implement-design.md`. Its "What happens" table is the contract for each outcome.
- Specs and waves: `docs/superpowers/specs/2026-12-02-spec-implement-design.md`. Its "Words" and "What happens" are the contract; setup.md has the plain-words version.
- What is proven on real services, untested, or a known issue: `docs/verify-first.md`.
- Linear, GitHub App, worker and target-repo setup: `docs/setup.md`. Update it with any change a person setting up would notice.

## Agent skills

### Issue tracker

Linear, workspace Baz Studio, team BAZ, project Factory. See `docs/agents/issue-tracker.md`.
