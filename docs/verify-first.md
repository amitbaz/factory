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
