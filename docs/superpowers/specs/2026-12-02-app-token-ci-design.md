# CI starts by itself on the factory's pull requests

Status: approved by Amit Baz on 2026-12-02. Issue #5. Items marked **[call]** are Claude's proposals; everything else was decided by Amit Baz or is in the issue.

## Why

Every PR the factory opens with `GITHUB_TOKEN` holds its CI until someone with write access clicks "Approve workflows to run", and again after each update. That gets old fast. The original design picked `GITHUB_TOKEN` on purpose (option C in the main spec) and noted that moving to a GitHub App token (option A) would be a small change. This is that change, as an opt-in.

## Goals

- In a repo that sets `FACTORY_APP_ID` and `FACTORY_APP_PRIVATE_KEY`, CI on a finished run's PR starts without approval.
- The PR author is still a bot (`<app>[bot]`), so the person who delegated can approve it.
- Repos without those secrets behave exactly as today.

## Non-goals and anti-goals

- No personal access token: the person would be the author and could not approve the PR.
- The App gets no **Workflows** permission; the agent still cannot change workflow files.
- Unfinished work must not run in CI. Blocked, stopped and failed runs push with `GITHUB_TOKEN`, which triggers nothing.
- The sandbox never sees the key or the App token.
- Setup automation (`init`) is #2, not this.

## Approaches

- **Factory script mints the token after the agent, only for finished runs. Picked.** Reuses `src/github-app.ts`. The token is fresh when used, and the key stays in the factory's own process.
- `create-github-app-token` action in the workflow. Dropped: it runs before the agent, so the one-hour token expires during a two-hour run, and it sits in the job env while the agent works.
- A separate push-and-PR step after the agent. Dropped: splits the result and the Linear reporting across two scripts for no gain.
- App token for every push. Dropped by Amit Baz: partial work from blocked, stopped and failed runs would trigger `push` workflows.

## Design

- **Token.** Split the installation-token part out of `dispatch()` in `src/github-app.ts` (still web standards only), with the repo and permissions as arguments. The worker keeps asking for `contents: write`; the runner asks for `contents: write, pull_requests: write`, scoped to the one repo.
- **Secrets.** `src/secrets.ts` also takes `FACTORY_APP_ID` and `FACTORY_APP_PRIVATE_KEY` out of `process.env`. Both optional; one without the other counts as absent. The key is stored as PKCS#8, same conversion as for the worker.
- **When.** In `runTicket`, the push and the PR use the App token only when the outcome is `done`, minted right before the push. Every other push uses `GITHUB_TOKEN`. Looking up branches before the agent keeps `GITHUB_TOKEN`.
- **Mint fails** (wrong key, or the installation hasn't accepted the new permission). **[call]** Fall back to `GITHUB_TOKEN` and add a line to the closing message: CI waits for approval because the App token could not be made, check the App's Pull requests permission. The finished work is not thrown away. The existing "allow Actions to create PRs" hint stays for the fallback path.
- **Git identity.** Sandcastle copies the runner's global git identity into the sandbox, so it must be set before the agent. **[call]** When the secrets are present, `implement.ts` looks up the App's slug (`GET /app` with the JWT) and its bot user id (`GET /users/<slug>[bot]`), and sets `user.name` `<slug>[bot]` and `user.email` `<id>+<slug>[bot]@users.noreply.github.com`. If the lookup fails, it keeps today's identity and carries on.
- **Workflows.** `implement.yml` declares the two secrets as optional and passes them to the implement step's env. `examples/implement-ticket.yml` passes them through.
- **Logs.** Unchanged rules: step names and `SafeError` with HTTP status only.

## Docs

- `docs/setup.md`: the App links add `pull_requests=write`; a note for existing installations to accept the new permission; an optional step 6 for the two repo secrets; keep step 6.3 (needed without the secrets or on fallback). Under "Before you rely on it", the three trade-offs from the issue: the agent's code runs in CI before anyone reads it (keep deploy tokens out of PR jobs, default workflow permission on read); the key sits in each opted-in repo and works on every repo the App is installed on; and, now narrower, a finished run's push also triggers `push` workflows.
- Main spec: option A becomes the opt-in, linked to this doc.
- `docs/verify-first.md`: new item — on a real repo with the secrets, a finished run's PR is authored by `<app>[bot]`, its CI starts without approval, and the delegating person can approve it. Also check the case where a finished run pushes nothing new and opens a PR on a branch an earlier partial run pushed with `GITHUB_TOKEN`: does the App-opened PR still start CI?

## Left to the builder

- Function names and how `RunDeps` carries the token choice. `run.test.ts` covers: done with App → App token for push and PR; not done → `GITHUB_TOKEN`; mint fails → fallback plus the note; no secrets → today.
- Exact wording of the fallback note and the setup steps.
