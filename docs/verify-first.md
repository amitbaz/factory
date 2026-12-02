# Verify first

Each item could change the design, so each is proven before the rest is built (see the design spec).

| # | Item | Result |
|---|------|--------|
| 1 | With client credentials as the only installation, delegating opens a session and sends the webhook. | **pass** — after only a client-credentials token request, the app could be chosen as delegate; creating a ticket delegated to it sent `AgentSessionEvent` `created` (status `pending`, `issueId` and `commentId` set, `sourceCommentId` empty) |
| 2 | `bwrap()` works on a GitHub-hosted Ubuntu runner. | **pass** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46750700140), `ubuntu-latest`, with the AppArmor profile |
| 3 | In that sandbox, the skills installed by the hook are found and `/implement` expands in a headless run. | **pass** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46750700140): skills installed by the hook; the agent quoted the first sentence of `/implement` and made one commit |
| 4 | The whole worker path fits in 5 seconds. | **pass on one run** — 1766 ms for token, ticket query, GitHub installation, token, dispatch and activity. Cold start unconfirmed; to be re-measured in Task 9 |
| 5 | A PR opened with `GITHUB_TOKEN` from the reusable workflow holds its CI for approval, and the delegating person can review it. | **pass** — [PR 1](https://github.com/amitbaz/sandcastle-dummy/pull/1) by `github-actions[bot]`: CI was held as `action_required`, ran after approval ([run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46750989215)), and the delegating person's approving review was accepted |
| 6 | Linear shows a stop or dismissal on the session in a way the script can read. | **pass for stop** — `prompted` event with `agentActivity.signal: "stop"`; `agentSession.status` is `stopping`, and the last prompt activity has `signal: "stop"`. **Dismissal not tested**: the schema has `dismissedAt`, and says dismissal removes the delegate (read, not observed). To be observed in Task 9 |

Also seen: `job.workflow_repository` / `job.workflow_sha` check out the factory itself; an invalid Claude token fails the run within seconds with a 401.

A label typed as `repo:owner/name` is stored as a group: `{ name: "owner/name", parent: { name: "repo" } }`.

## End to end, with real tickets

| Situation | Result |
|---|---|
| Missing `ready-for-agent`, then added and replied | **pass** — the session asked for the label; the reply started a run |
| Finished | **pass** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46764448071), [PR 2](https://github.com/amitbaz/sandcastle-dummy/pull/2) by `github-actions[bot]`, ticket In Review, 👀, closing message |
| Changes asked for on an open PR | **pass** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46765166321) added a commit to PR 2, no new PR |
| Blocking question, then answered | **pass** — [blocked](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46765618567), then [answered](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46765853512) with PR 3 |
| Stop mid-run | **partly** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46766395373) aborted 17 s after the request, 3 partial commits pushed, no PR. But a reply queued during the run started [another run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46766654547) when the first ended |
| Undelegated mid-run, crash or timeout, merged PR, dismissal, another Node version | **not tested** |

The worker handled 7 events in 0.5 to 3.1 s, plus 2 stop events it ignores on purpose. In the first and the answered run, the public log was searched for ticket text and had none.

## Known issue, fixed but not retried

Linear holds a reply while a run is going and delivers it when the run ends. After a stop the ticket is back in Todo, so that reply started a new run. Fixed in code by removing the delegate on stop, before the closing message; not yet retried with a real ticket.

Not covered: if removing the delegate fails, or the GitHub job is cancelled, cleanup's error message can still release the reply.

## App token (issue #5), not yet tested

On a real repository with `FACTORY_APP_ID` and `FACTORY_APP_PRIVATE_KEY` set:

| Check | Result |
|---|---|
| A finished run's PR is authored by `<app>[bot]`, its CI starts without approval, and the delegating person can approve it. | **not tested** |
| Commits on a finished run are authored by `<slug>[bot]`. | **not tested** |
| A finished run pushes nothing new and opens a PR on a branch that an earlier partial run pushed with `GITHUB_TOKEN`: does the PR opened with the App token still start CI? | **not tested** |
