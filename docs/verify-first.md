# Verify first

Each item could change the design, so each is proven before the rest is built (see the design spec).

| # | Item | Result |
|---|------|--------|
| 1 | With client credentials as the only installation, delegating opens a session and sends the webhook. | not run yet |
| 2 | `bwrap()` works on a GitHub-hosted Ubuntu runner. | **pass** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46750700140), `ubuntu-latest`, with the AppArmor profile |
| 3 | In that sandbox, the skills installed by the hook are found and `/implement` expands in a headless run. | **pass** — [run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46750700140): skills installed by the hook; the agent quoted the first sentence of `/implement` and made one commit |
| 4 | The whole worker path fits in 5 seconds. | not run yet |
| 5 | A PR opened with `GITHUB_TOKEN` from the reusable workflow holds its CI for approval, and the delegating person can review it. | **pass** — [PR 1](https://github.com/amitbaz/sandcastle-dummy/pull/1) by `github-actions[bot]`: CI was held as `action_required`, ran after approval ([run](https://github.com/amitbaz/sandcastle-dummy/actions/runs/46750989215)), and the delegating person's approving review was accepted |
| 6 | Linear shows a stop or dismissal on the session in a way the script can read. | not run yet |

Also seen: `job.workflow_repository` / `job.workflow_sha` check out the factory itself; an invalid Claude token fails the run within seconds with a 401.
