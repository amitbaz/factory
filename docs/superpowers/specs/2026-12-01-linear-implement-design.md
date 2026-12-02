# Factory: delegate a Linear ticket, get a pull request

Status: approved by Amit Baz on 2026-12-01. Items marked **[call]** are Claude's proposals; everything else was decided by Amit Baz or is a documented fact.

Delegating an issue that has sub-issues builds the whole spec: see [the spec design](2026-12-02-spec-implement-design.md).

## Intent

The factory is an event-driven SDLC pipeline: delegating a Linear ticket triggers sandboxed Claude Code agents in GitHub Actions that take issues from triage and spec to reviewed pull requests. This document covers the first piece, **`implement`**: a ticket that is Todo, `ready-for-agent` and delegated to `factory` becomes a PR.

Amit uses it first. The repository is public so that anyone can run their own.

## Goals

- Delegating a ready ticket starts a run in the right repository, with no polling and no laptop involved.
- The PR and commits come from a bot, so the person who delegated can review and approve the PR.
- Progress, questions, failures and the result appear on the ticket.
- Anyone can set it up with their own accounts. Nothing personal is hardcoded: no Linear IDs, repo names or bot names.
- Triage, spec and review can be added later, each as one workflow plus one script.

## Non-goals (this piece)

- Triage, spec, review, and `@factory` mentions (`mention`). Each gets its own design.
- The `init` command (`npx github:amitbaz/factory init`): built after `implement` works end to end. Until then, a setup document.
- Continuing a running job. A reply starts a new run.
- Merging PRs, or reacting to PR review comments.
- Services for target repos (databases, browsers), private package registries, languages other than Node.

## Anti-goals

- A shared, hosted worker. Each user deploys their own and holds their own secrets.
- An agent that can read the Linear, GitHub or worker credentials.
- A ticket left In Progress with nobody working on it.
- A run starting without a `repo:` label.

## Approaches considered

What the worker listens to:

1. **Issue-update webhooks.** The payload has state, labels and delegate, so the worker needs no Linear credentials and no 10-second acknowledgment. But there is no conversation, and `@factory` would need a second mechanism later.
2. **Agent sessions. Picked.** Linear opens a conversation thread on the ticket for an app and sends the worker a webhook. The worker needs Linear credentials (the payload has no state or labels) and must post something within 10 seconds. One mechanism serves delegation now and `@factory` mentions later.
3. **Both.** Best experience, twice the moving parts.

Amit picked 2, with `@factory` mentions planned for later. Agent sessions are only Linear's thread and status; Linear's own agent is not involved. The agent API is a developer preview, so all calls to it live in one file.

How the worker knows the repository: a Linear team map, a Linear project map, or a label. **Picked: a `repo:owner/name` label**; without it nothing runs.

How the PR is opened, given that a target's CI would run the agent's unreviewed code with that CI's secrets:

- **A. A GitHub App token.** CI starts at once and the author is the app's own bot, but the app key sits in every target repo and tokens last one hour.
- **B. Like A, without pushing unfinished work.** Failed runs lose their work.
- **C. The workflow's `GITHUB_TOKEN`. Picked.** GitHub holds `pull_request` runs until someone with write access approves them (after each update too), as it does by default for its own Copilot agent. Plain pushes trigger nothing. No key in target repos; the author is `github-actions[bot]`. Option A is now available as an opt-in, for finished runs only: see [2026-12-02-app-token-ci-design.md](2026-12-02-app-token-ci-design.md).

## Flow

```
Linear: delegate to factory
  -> POST AgentSessionEvent -> worker
       verify signature, look the ticket up, check conditions
       not met -> say what is missing in the session, stop
       met     -> repository_dispatch "implement-ticket" on owner/name
                  + "asked owner/name to start" in the session
  -> target repo: caller workflow -> amitbaz/factory implement.yml
       check out target, check out factory, install bwrap
       tsx implement.ts
         recheck conditions, In Progress, 👀, run link in session
         sandcastle run: Claude in bwrap, /implement, commit
         bot pushes branch, opens PR, ticket -> In Review
         closing message in the session
```

## Conditions to run

All four, checked by the worker and again by `implement.ts` (which checks that the label names the repo it is running in):

1. The ticket's delegate is this app.
2. Its state is Todo. **[call]** Checked by Linear's state type `unstarted`, since names differ between workspaces.
3. It has the label `ready-for-agent`.
4. It has exactly one label `repo:owner/name`, and the GitHub App is installed on that repository. The installation is the allowlist. **[call]** Two `repo:` labels count as unmet.

*(Changed by [the triage design](2026-12-02-triage-design.md): `ready-for-agent` is no longer required, and Backlog and Triage states are accepted as well as Todo.)*

A `created` event and a `prompted` event (a reply) get the same check. A mention on a ticket not delegated to the app is answered with what is missing. A session with no ticket is answered "I only work on tickets for now".

## What happens

| Situation | Result |
|---|---|
| Conditions met | 👀 on the ticket, session says it started with a link to the run, ticket → In Progress |
| Something missing | No run. The session says what; a reply rechecks |
| Finished | Bot pushes Linear's suggested branch name, opens a ready (not draft) PR with the `/pr` body, ticket → In Review, short closing message with the PR link |
| Agent has a blocking question | No PR. Question posted in the session, ticket → Todo. A reply starts a fresh run with the session's messages included |
| Crash, timeout or no commits | Session error with the run link, ticket → Todo, partial commits pushed to the branch |
| Delegated or replied to while running | The second run does not start |

*(Triage adds rows to this table and changes "→ Todo" to "the state the ticket had"; see [the triage design](2026-12-02-triage-design.md).)*

**[call]** "In Progress" is the team's first `started` state by position. "In Review" is the `started` state with that name; a team without one stays In Progress. "→ Todo" restores the state the ticket had when the run began.

**[call]** A run queued behind another must not start by itself when the first ends and the ticket returns to Todo. The script exits if the ticket was moved out of In Progress to Todo after `requestedAt`, by anyone. *(Changed while building: was "if the app moved"; whether Linear names the app as actor is unproven.)*

**[call] Stopping a run.** The script checks Linear every minute. If the ticket is no longer delegated to the app, has left In Progress, or the session was stopped or dismissed, it aborts the agent, pushes partial commits, opens no PR, leaves the ticket's state as the person set it (or restores Todo if it is still In Progress), and says so in the session. Before that closing message the app removes itself as the delegate, if it still is, because the message makes Linear deliver replies held during the run and one of them would start a new run; a person starts again by delegating again. *(Added after the first real tickets.)* A stop signal reaching the worker is never treated as a reply. This needs no extra GitHub permission.

**Reruns.** A branch with an open PR: the run continues on it and updates the PR. A branch whose PR was closed or merged: a fresh branch from the default branch, named with the next free suffix (`-2`, `-3`) **[call]**. A branch with no PR (an earlier failed or blocked run): the run continues from it **[call]**. "No commits" means none added by this run; when continuing a branch that has no PR, it means none ahead of the default branch, so earlier work can still get its PR. *(Second half added while building.)*

## Worker

- One `fetch(request, env)` handler using web standards only (WebCrypto, fetch), so it runs on Cloudflare, Deno Deploy, Vercel and similar. A Cloudflare configuration ships with it.
- Verifies the Linear HMAC signature over the raw body, and rejects timestamps older than a minute.
- Works synchronously and answers within Linear's 5 seconds. **[call]** If the dispatch fails, it says so in the session ("reply to try again") and answers 200. It does not rely on Linear's retries, which the timestamp check may reject. It answers 500 only if it cannot post to the session either.
- Says "asked owner/name to start", not "started": a missing or disabled caller workflow still accepts the dispatch. The ticket then stays Todo. "Started" comes from the script.
- Gets a Linear token with client credentials, and a GitHub App installation token scoped to the one target repository.
- Dispatch payload: `issueId`, `issueIdentifier`, `sessionId`, `requestedAt`. Nothing from the ticket's text.
- Secrets: `LINEAR_WEBHOOK_SECRET`, `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, `FACTORY_APP_ID`, `FACTORY_APP_PRIVATE_KEY`.

Linear's client-credentials token lasts 30 days and has no refresh token. Asking for a different scope set revokes the app's existing tokens, so the scopes are one shared constant: `read,write,app:assignable,app:mentionable`. **[call]** `app:mentionable` is included now so adding mentions later changes no scopes.

## Workflows

The caller, in each target repo:

```yaml
name: Implement Ticket
on:
  repository_dispatch:
    types: [implement-ticket]
permissions:
  contents: write
  pull-requests: write
jobs:
  implement:
    uses: amitbaz/factory/.github/workflows/implement.yml@main
    secrets:
      LINEAR_CLIENT_ID: ${{ secrets.LINEAR_CLIENT_ID }}
      LINEAR_CLIENT_SECRET: ${{ secrets.LINEAR_CLIENT_SECRET }}
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

The event name is tracker-neutral, so one caller file can serve another tracker later: its secrets become optional inputs and its code sits beside Linear's. Nothing is built for that now.

Secrets are passed by name because `secrets: inherit` is documented only within an organization or enterprise. Others should pin a release tag instead of `main`.

`implement.yml` (reusable, `workflow_call`):

- Concurrency group per `issueId`, not cancelling the running one.
- Checks out the target with `persist-credentials: false` (the agent can read `.git/config`) and full history, and factory into a separate directory at `job.workflow_repository` / `job.workflow_sha`.
- Installs Node, Claude Code, bubblewrap, and the AppArmor profile Ubuntu needs (sandcastle's `fixCommand`).
- Runs `tsx implement.ts` from the factory checkout.
- *(The triage design raised the job timeout to 180 minutes.)*
- **[call]** Job timeout 150 minutes; the script aborts the agent at 120, leaving room to report. A last step, run on failure or cancellation, reports the error and restores Todo if the ticket is still In Progress.

**[call]** Node comes from the target's `.nvmrc` if present, otherwise 24. The package manager comes from the lockfile (pnpm, else npm).

## `implement.ts`

Takes the four payload fields; reads everything else from Linear.

- Runs sandcastle `run()` with `bwrap()`, `claudeCode("claude-opus-5-5")`, and `branchStrategy` set to the ticket's branch.
- Sets the runner's git identity first; sandcastle copies it into the sandbox. **[call]** Name `factory`, with the `github-actions[bot]` no-reply address.
- A `sandbox.onSandboxReady` hook installs the skills into the sandbox's private home (`npx skills@latest add mattpocock/skills -g -a claude-code`) and runs the package install. Hooks at one point run in parallel and default to 60 seconds, so it is one chained command with a longer timeout. Never a host hook: the target's install scripts must not run beside the secrets.
- The sandbox env holds only `CLAUDE_CODE_OAUTH_TOKEN`.
- The prompt starts with `/implement` (the skill disables model invocation, so it must be typed) and carries the ticket's title, description, comments and earlier session messages. It says Linear, pushing and the PR are handled outside, so a target repo's rules about its own Linear tools do not apply; and that the PR body must follow `/pr`.
- Each task's prompt lives in its own Markdown file (`prompts/implement.md`) with `{{PLACEHOLDERS}}`. The script fills it in and passes it inline, never through sandcastle's `promptFile`, which runs `` !`command` `` expressions; ticket text is untrusted.
- Returns structured output, validated with a schema: `done` (PR title, PR body, summary) or `blocked` (question). Malformed output fails the run; a reply retries it. *(Changed while building: was two retries. Sandcastle's retry copies a file out of the sandbox following symlinks, which a malicious ticket could abuse.)*
- Posts a progress message at least every 10 minutes, since Linear marks a session stale after 30.
- **[call]** Agent output and ticket text never go to the Actions log, which is public on public repos; the log has only the script's own steps. Sandcastle's log file is uploaded as an artifact only when the target repo is private.
- Pushes and opens the PR with `GITHUB_TOKEN`, which the sandbox never sees, with git hooks disabled.

## GitHub credentials

- **Worker:** one GitHub App per user, installed on their target repos, with contents write (needed for `repository_dispatch`). Its key is only in the worker.
- **Workflow:** `GITHUB_TOKEN` with the two permissions in the caller. It cannot push changes to `.github/workflows`; such a run ends as an error.

## Setup (document now, `init` later)

1. Create a Linear app named `factory`: webhooks on with the worker's URL, **Agent session events** ticked, client credentials on.
2. Create the GitHub App and install it on the target repos.
3. `claude setup-token`.
4. Deploy the worker with its secrets.
5. In each target repo: add the caller workflow and the three secrets, and allow GitHub Actions to create pull requests (Settings › Actions › General).
6. In Linear: create `ready-for-agent` and `repo:owner/name` labels.

## Trust

- Ticket text is untrusted. The sandbox hides everything but the repo and the Claude token, so a malicious ticket cannot reach Linear, GitHub or the worker's secrets.
- Accepted: the sandbox's network is open, so an agent following planted instructions could send out the target's code or the Claude token.
- A target's CI runs only after a person approves it. The setup document says to read the diff first, and to keep powerful secrets (deploy tokens) out of PR jobs.
- Anyone in the Linear workspace who can delegate can start a run.

## Verify first

Each could change the design, so they come before the rest is built:

1. With client credentials as the only installation, delegating opens a session and sends the webhook. (A client-credentials request replaces an authorization-code installation.)
2. `bwrap()` works on a GitHub-hosted Ubuntu runner.
3. In that sandbox, the skills installed by the hook are found and `/implement` expands in a headless run.
4. The whole worker path fits in 5 seconds.
5. A PR opened with `GITHUB_TOKEN` from the reusable workflow holds its CI for approval, and the delegating person can review it.
6. Linear shows a stop or dismissal on the session in a way the script can read.

## Testing

**[call]** Unit tests for the parts where a mistake is costly: signature check, condition check (including the `repo:` label), and choosing the outcome from the agent's result. The rest is proven by delegating a real ticket on a throwaway repo, one for each row of "What happens".

## Left to the builder

File layout (with the agent-session calls in one file, and the Linear code and conditions shared by worker and script), library choices, message wording, test runner, and the setup document's form.
