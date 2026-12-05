# Setup

You need a GitHub account, a Cloudflare account (free is enough), a Linear workspace where you can create apps, and Claude Code with a Pro or Max plan. Do the steps in order. Replace `YOURNAME`, `YOURSUBDOMAIN`, `ORG`, `KEY.pem` and `owner/name` where they appear; nothing else in the links needs changing.

You will need `node`, `npm`, `openssl` and the GitHub CLI (`gh`, signed in) on your computer. Node must be version 24 or newer.

## 1. Create the GitHub App

The worker uses this App to tell your repository that a ticket was delegated. The worker can only start runs in repositories the App is installed on, so the App is also the list of repositories the factory may work on.

1. Open this link and click **Create GitHub App**:

   https://github.com/settings/apps/new?name=hopper-YOURNAME&url=https://github.com/amitbaz/hopper&public=false&webhook_active=false&contents=write&pull_requests=write

   (App names are unique across GitHub, so put your own name in place of `YOURNAME`. The link sets the webhook off and the Contents and Pull requests permissions to Read and write. Leave everything else.)

   This creates an App owned by your personal account, which cannot be installed on an organization's repositories. For an organization, use this link instead, with the organization's name in place of `ORG`:

   https://github.com/organizations/ORG/settings/apps/new?name=hopper-YOURNAME&url=https://github.com/amitbaz/hopper&public=false&webhook_active=false&contents=write&pull_requests=write

   An App you created before Pull requests was added needs it by hand: open the App's **Permissions & events**, set **Pull requests** to **Read and write** and save. Then each installation must accept the request, on the account's **Settings > Applications** page (for an organization, its own Installed GitHub Apps page). Until it does, runs fall back to waiting for approval (see "Before you rely on it").
2. On the App's page, write down the **App ID**.
3. Scroll to **Private keys**, click **Generate a private key**, and keep the downloaded `.pem` file for step 4.
4. Click **Install App** in the left menu, install it on your account, choose **Only select repositories**, and pick the repositories you want the factory to work on. Only those can ever receive a run.

## 2. Deploy the worker to Cloudflare

From a clone of this repository:

1. `npm ci`
2. `npx wrangler login` and approve in the browser.
3. `npx wrangler deploy`. If it asks you to choose a `workers.dev` subdomain, pick one. It prints the worker's address, `https://hopper.YOURSUBDOMAIN.workers.dev`. Write down `YOURSUBDOMAIN`.

To redeploy on every merge to `main` instead of by hand (optional): in your fork, create a GitHub environment named `production`, add an environment secret `CLOUDFLARE_API_TOKEN` (a Cloudflare API token made from the **Edit Cloudflare Workers** template), and a repository variable `CLOUDFLARE_ACCOUNT_ID` (shown by `npx wrangler whoami`). CI then deploys after the tests pass. Without the variable the deploy job is skipped.

A subdomain you have only just created or changed can take a few minutes before its certificate works. If Linear says it cannot reach the address in the next step, wait and try again.

## 3. Create the Linear app

1. Open this link (you must be a workspace admin):

   https://linear.app/settings/api/applications/new?distribution=private&developer.name=YOURNAME&oauth.client_name=Hopper&oauth.client_uri=https%3A%2F%2Fgithub.com%2Famitbaz%2Fhopper&oauth.grant_types=authorization_code&oauth.grant_types=client_credentials&webhook.enabled=true&webhook.url=https%3A%2F%2Fhopper.YOURSUBDOMAIN.workers.dev&webhook.resourceTypes=AgentSessionEvent

   It fills in the app name `Hopper`, turns on client credentials, and points the webhook at your worker with **Agent session events** ticked. `Hopper` is the default Foreman name you delegate to in Linear (you may choose any name you prefer; the code resolves its own identity from the token). Check those three and save.
2. Write down the **Client ID**, the **Client secret** and the **Webhook signing secret**.

## 4. Give the worker its five secrets

Run each command on its own, from the repository folder, and paste the value when it asks. Do not paste several commands at once: the next command would be taken as the value.

The Linear webhook signing secret:

```
npx wrangler secret put LINEAR_WEBHOOK_SECRET
```

The Linear client ID:

```
npx wrangler secret put LINEAR_CLIENT_ID
```

The Linear client secret:

```
npx wrangler secret put LINEAR_CLIENT_SECRET
```

The GitHub App ID:

```
npx wrangler secret put FACTORY_APP_ID
```

The GitHub App private key:

```
openssl pkcs8 -topk8 -nocrypt -in KEY.pem | npx wrangler secret put FACTORY_APP_PRIVATE_KEY
```

The last command converts the key to the format the worker needs and passes it straight in. Use the name of the `.pem` file you downloaded in place of `KEY.pem`. When it works, delete that file.

## 5. Install the Linear app in your workspace

The app is installed by asking Linear for a token once with its client credentials. This does not use the "install" link on the app's page.

zsh (the default on a Mac):

```
read -r "ID?Client ID: "; read -rs "S?Client secret: "; echo; curl -s https://api.linear.app/oauth/token -d grant_type=client_credentials -d 'scope=read,write,app:assignable,app:mentionable' -d "client_id=$ID" --data-urlencode "client_secret=$S" | grep -q access_token && echo INSTALLED || echo FAILED; unset S
```

bash:

```
read -rp "Client ID: " ID; read -rsp "Client secret: " S; echo; curl -s https://api.linear.app/oauth/token -d grant_type=client_credentials -d 'scope=read,write,app:assignable,app:mentionable' -d "client_id=$ID" --data-urlencode "client_secret=$S" | grep -q access_token && echo INSTALLED || echo FAILED; unset S
```

It prints `INSTALLED`. The app `Hopper` can now be picked as a ticket's delegate.

Do not request a token with a different list of scopes later: Linear then cancels the app's existing tokens.

## 6. Set up each repository

Do this once for every repository you installed the GitHub App on. In a clone of it:

1. Copy [`templates/factory.yml`](../templates/factory.yml) to `.github/workflows/factory.yml` in the repository and commit it **to the default branch**. A workflow that is not on the default branch is not started.
2. Add three secrets. Run each command on its own and paste the value when it asks. Do not paste several at once: the next command would be taken as the value.

   The Linear client ID from step 3:

   ```
   gh secret set LINEAR_CLIENT_ID
   ```

   The Linear client secret from step 3:

   ```
   gh secret set LINEAR_CLIENT_SECRET
   ```

   The Claude token. Run `claude setup-token`, sign in, and copy the token it prints as **one line**. A token pasted across two lines does not work. Then:

   ```
   gh secret set CLAUDE_CODE_OAUTH_TOKEN
   ```
3. On GitHub open the repository's **Settings > Actions > General**, scroll to **Workflow permissions**, and tick **Allow GitHub Actions to create and approve pull requests**. Save. Without the two secrets of step 6.5, this is needed: the pull request is opened with the workflow's own token. With them, it is still needed when a run falls back to that token.
4. The caller points at `amitbaz/hopper/.github/workflows/run.yml@main`, which follows every later change to this repository. Change `@main` to a release tag once one exists, or to a full commit SHA, which cannot be moved. A tag can be moved by the repository's owner. Even then, Claude Code and pnpm are installed at their latest versions on each run.

   Set up when the caller used `factory-ticket` and `factory.yml@main`? Copy [`templates/factory.yml`](../templates/factory.yml) over `.github/workflows/factory.yml` in each target repository and redeploy the worker (`npx wrangler deploy`), which now dispatches `factory-run` into `run.yml`. Do both together: an old caller and a new worker, or the reverse, start nothing. You can also rename your Linear app from `factory` to `Hopper` on its Linear settings page without changing any secrets or tokens.

   Set up when this repository was `amitbaz/factory`? In each target repository, change the caller's `uses:` to `amitbaz/hopper/...`. `npx wrangler deploy` now makes a new worker named `hopper` next to the old `factory` one, so set its five secrets again (step 4), change the Linear app's webhook URL to `https://hopper.YOURSUBDOMAIN.workers.dev`, then delete the old worker with `npx wrangler delete --name factory`. Renaming your GitHub App to `hopper-YOURNAME` is optional and changes nothing else.

5. Optional, to let CI start by itself. Without it, CI on each pull request waits for someone with write access to approve it. With it, a finished run's pull request is opened with a token from your GitHub App, and CI starts at once. The author is the App's bot, not you, so you can approve the pull request. Run each command on its own and paste the value when it asks.

   If you copied `templates/factory.yml` before this was added, copy it again: the caller must pass the two secrets on.

   The GitHub App ID from step 1:

   ```
   gh secret set FACTORY_APP_ID
   ```

   The GitHub App private key:

   ```
   openssl pkcs8 -topk8 -nocrypt -in KEY.pem | gh secret set FACTORY_APP_PRIVATE_KEY
   ```

   Use the name of the `.pem` file in place of `KEY.pem`. Section 4 ("Give the worker its five secrets") told you to delete that file. Keep it until every repository has the secret, or generate a new key on the App's page. The App needs Contents and Pull requests set to Read and write (step 1). Blocked, stopped and failed runs still push with the workflow's token, so unfinished work does not start CI.

## 7. Create the labels in Linear

In your Linear workspace create:

- `repo:owner/name`, with your repository in place of `owner/name`, for example `repo:amitbaz/my-app`. Type it exactly like that. Linear shows it as a group called `repo` with `owner/name` inside; that is expected. Make one `repo:` label for each repository.
- `design` (optional). Add it to a ticket when you want triage to pause with a design proposal before writing code, even for a small change. The factory removes it automatically once the proposal is posted. Workspaces that do not use it do not need to create it.

## 8. Try it

1. Create a ticket. Give it the label `repo:owner/name` and a description of what you want. It can be in Backlog, Triage or Todo. A ticket In Review, where a finished run leaves it, can start a new run too. Add the optional `design` label if you want to review a design proposal before implementation.
2. Set its **Delegate** to `Hopper`. The ticket must be created and saved first. Linear tells no one about a ticket still being written.
   Or mention `@Hopper` in a comment on it. If the ticket has no delegate, the mention delegates it to `Hopper` and the run starts the same way. A ticket delegated to someone else keeps its delegate, and the session asks you to delegate it to `Hopper`.
3. A session opens on the ticket. Within a few seconds it says it will work on this in the repository, then the ticket moves to In Progress with a link to the run, which you can follow in the repository's Actions tab. The session says it is triaging, then either proposes a design or moves straight to implementing. While it works, the session shows a checklist of the run's steps and one line, replaced as it goes, with what the agent is doing (the file it reads or the command it runs). That line and the session's other updates go to Linear only, never to the Actions log.
4. To build a whole spec, make a parent issue with the label `repo:owner/name`, and give it sub-issues. Set "blocked by" links between the sub-issues for the order they must be built in. The sub-issues need no `repo:` label. Delegate the parent issue to `Hopper`. The session says it is building the spec and lists the first wave. The run is a set of jobs in the Actions tab: `start`, one `build` job per ticket, and `merge`. When every ticket is merged, the factory opens one pull request that closes the spec and all its tickets.

## What happens

| Situation | Result |
|---|---|
| All conditions met, no Agent Brief yet (or has `design` label) | The ticket moves to In Progress, the session links to the run and says it is triaging. |
| All conditions met, latest app triage comment is an Agent Brief (and no `design` label) | No triage. The ticket moves to In Progress and the agent implements it. |
| Triage finds it ready | An Agent Brief comment is posted, the session says it is implementing, then the same as "The agent finished" below. |
| Triage proposes a design (or `design` label was set) | A Design Proposal comment is posted, the `design` label is removed if present, and the proposal appears in the session. If the ticket started in Triage, it moves to Backlog (or Todo if there is no Backlog state); otherwise it returns to the state it had. Reply to approve or ask for changes. |
| Triage needs information | A Triage Notes comment is posted with what is settled and what is open. The questions appear in the session, the ticket returns to the state it had (including Triage), and `Hopper` stays as delegate. Reply to triage again. |
| Triage finds it needs a person | A Human Brief comment is posted with why an agent cannot do it, the session says so, and `Hopper` is taken off the ticket. If the ticket started in Triage, it moves to Backlog (or Todo if there is no Backlog state); otherwise it returns to the state it had. To have it implemented anyway, delegate it again and say so. |
| Triage finds it already built, rejects it, or tries a reported bug and cannot reproduce it | A comment explains why, the session says so, and `Hopper` is taken off the ticket. If the ticket started in Triage, it moves to Backlog (or Todo if there is no Backlog state); otherwise it returns to the state it had. It is not closed. Delegate it again if you want it reconsidered. |
| Something is missing (not in Todo, Backlog, Triage or In Review, no or two `repo:` labels, App not installed on that repository) | No run. The session says what is missing. Fix it and reply in the session to check again. If a mention delegated the ticket, `Hopper` stays as its delegate. |
| The agent finished | A reviewer agent reads the change. Blocking findings get a fix round and a re-review of what it added, up to three reviews. Then a PR writer agent writes the pull request: why, summary, decisions, the checks the implementer ran (Evidence), merge danger, and the review. The pull request is opened even when blocking findings are still open; they are listed under Review for you to check. The review also says when it didn't run, when time ran out for another round, or when a fix round failed after committing. The ticket moves to In Review and the session posts the summary with the review and links to the PR, which also appears as a link on the session. A ticket run can take up to about 5.6 hours (a 340-minute step). |
| The agent has a question | No PR. The question appears in the session and the ticket returns to the state it had. Reply to start a new run that includes your answer. |
| The run crashed or timed out, or made no commits | The session shows an error with the run link, and the ticket returns to the state it had. This includes triage crashing, timing out or returning an unreadable result. Each case gets its own error. A crash after commits pushes them to the branch and the error says so; if that push fails, the error says it couldn't push the partial work. A crash before any new commit says nothing from the run reached GitHub. "Made no commits" says only that there is nothing to open a pull request from. Reply in the session to try again. |
| Triage found it ready, then the implementer fails or asks a question | The Agent Brief comment stays on the ticket, so your reply goes straight to the implementer without triage. |
| You reply or delegate again while the ticket is In Progress (or another started state that is not In Review) | No new run, and nothing is queued. The session says that a run may still be going and did not get the message, or that someone moved the ticket there by hand. |
| You want changes on the open pull request | Leave the ticket In Review and reply in the session, or mention `@Hopper` with what to change. The new run continues on the same pull request, and the ticket returns to In Review however the run ends. In Review is matched by name, ignoring case; a team without a state named "In Review" moves the ticket to Todo first. |
| You stop the session, take the ticket off `Hopper` or move it away from In Progress | The run stops within about a minute, no PR is opened, `Hopper` is taken off the ticket, and the session says so. Replies do not restart it: delegate the ticket to `Hopper` again. |

### Specs

A spec is a delegated issue that has at least one open sub-issue. Its sub-issues are its tickets. Only direct sub-issues count. The factory builds the tickets in waves: a wave is every ready ticket, at most 5, built at the same time. A ticket is ready when every ticket that blocks it inside the spec is merged, Done or Canceled. A blocker outside the spec must be Done or Canceled. The spec branch is the spec's Linear branch name; each wave is merged into it, one merge commit per ticket.

| Situation | Result |
|---|---|
| Spec delegated | The spec moves to In Progress, the session links to the run and says it is building the spec. |
| A wave starts | Each ticket in it moves to In Progress and the session lists the wave. With two or more tickets, a planner agent first posts notes for the wave as a comment on the spec, so the builders agree on names. It may hold a ticket back for a later wave. |
| A ticket is built | A builder job runs the ticket on its own runner, with triage first if it has no Agent Brief comment yet (or has the `design` label), then the same review loop as a single ticket (up to three reviews with fix rounds between). Its summary is posted as a comment on the ticket, ending with a *Review and checks* section: the review's outcome, any blocking findings still open, and the checks the implementer ran. Open findings do not set the ticket aside: it is merged, and they show in the spec's pull request. A builder job can take up to about 5.6 hours (a 340-minute step). |
| A wave is merged | The built tickets are merged into the spec branch and pushed, and their ticket branches are deleted. With two or more tickets, a merger agent merges them, fixes conflicts and runs the repository's checks. The session says what merged and what is next, and the next wave starts. |
| Every ticket merged | One pull request from the spec branch, written by a PR writer agent: its title, why, summary, decisions and merge danger. Code adds one section per ticket with the first sentence of its summary and its review and checks, the merger's checks as Evidence, and a line that closes the spec and every ticket. If the writer fails, the title is the spec's and the body keeps the code-built parts. The spec and the tickets move to In Review, and the session links to the PR. |
| A ticket gets stuck (question, needs information, needs a person, rejected, failed, or could not be merged) | The ticket and every ticket that depends on it are set aside. The others go on. When nothing more is ready, the session lists each set-aside ticket with a label (Question, Needs a person, Won't do, Failed or Not merged); an already-implemented ticket says it needs no work, so close it or take it out of the spec; a bug triage could not reproduce asks for steps that reproduce it, or to close it or take it out of the spec. The spec and every unmerged ticket return to the state they had. Merged tickets stay In Progress. |
| You reply to that question | A new spec run. Merged tickets are skipped. Each stuck ticket continues from its own branch with your reply in view. |
| You move one ticket out of In Progress during a wave | That ticket's builder stops and the ticket is set aside. The others go on. |
| A ticket is In Progress or In Review and not part of the current wave (you moved it, or it was delegated alone) | The spec run does not build it. Its dependents wait until it is Done or Canceled, and the closing message names it. |
| A ticket is added to the spec during a run | The next wave picks it up. |
| You stop the spec's session, take the spec off `Hopper`, or move it away from In Progress | Every builder stops and pushes its partial commits to its own branch. No PR is opened and no further wave starts. The unmerged tickets and the spec go back to their state, and the session says so. Delegate the spec again to restart. Stopping in Linear is the supported way to stop a spec. |
| You cancel the run in GitHub | The built tickets and the spec go back to their state and the session says "The run was cancelled in GitHub Actions." and that the spec branch has none of the wave's tickets. Not yet proven on a real run (see `docs/verify-first.md`). |
| You delegate a ticket of a spec while the spec is being built | No run. The session says the spec run will build it. |
| You delegate a ticket whose blockers are not Done or Canceled | No run. The session names the blockers and suggests delegating the spec. |
| You delegate a spec with every ticket merged and its PR open | Nothing is built, merged or pushed, and the spec does not move. The session links to the PR. |
| A spec has no `repo:` label, or two | No run, as for a ticket. |
| A job crashes or times out | Its cleanup restores what it moved and the session shows an error with the run link. A builder that crashed is set aside as failed. Reply to try again. A merge job, or a later wave's start job, that dies before the factory starts is the exception: see "If something goes wrong". |

A spec run needs no change to setup: the same caller workflow, secrets and labels. The wave dispatch uses the workflow's own token, so the caller keeps `contents: write` (the template has it). A private repository on a free plan runs at most 20 jobs at once, which caps how many builders run in parallel. The planner runs on Sonnet and the merger on Opus.

## If something goes wrong

- **The runner died and the ticket stays In Progress.** Move the ticket to Todo and reply in the session.
- **A spec run stopped and the spec stays In Progress.** A merge job, or the start job of a later wave, died before the factory started (for example the runner was lost or `npm ci` failed during setup), so nothing restored the spec. The session shows nothing, or a generic error asking for a reply, and a reply then only says the spec is In Progress. The same happens if the spec's `repo:` label changes during a run: the next wave is skipped. Move the spec to Todo and reply in the session; merged tickets are skipped.
- **The session says "Got it. I'll work on this in …" and nothing follows.** The caller workflow is not on the default branch, Actions are disabled in the repository, or the run was skipped: its log in the Actions tab then has a line starting with `skipped:` that gives the general reason, such as "the ticket does not meet the start conditions". The log never names the ticket's details. To see which condition is missing, reply in the session: the reply lists it.

## Before you rely on it

- **Read the diff before you approve CI, or know that CI runs without you.** Without the App secrets (step 6.5), a pull request opened by the factory does not run your CI until someone with write access approves it, and again after each update. That is on purpose: the agent can change files that CI runs. Read what changed first. With the secrets, CI on a finished run's pull request starts at once, so the agent's code runs before anyone has read it. If the App token cannot be made, the run falls back to the approval path, and its closing message says so.
- **Keep deploy tokens and other powerful secrets out of jobs that run on pull requests, and leave the default workflow permission on read.** Anything a pull request's CI can read, a pull request's code can read.
- **With the App secrets, the key sits in each repository that has them,** and it works on every repository the App is installed on. Anyone who can read that secret can open pull requests, with the App's rights, on all of them. Install the App only where you need it.
- **With the App secrets, a finished run's push also starts your `push` workflows,** not just the pull request ones. Blocked, stopped and failed runs push with the workflow's token and start nothing.
- **The agent's network is open.** The sandbox hides your other files and every secret except the Claude token, but an agent following instructions planted in a ticket could still send the repository's code, or that token, to the internet. This is a known, accepted risk. Delegate only tickets you trust, and remember that anyone in the Linear workspace who can delegate can start a run.
- **A malformed result fails the run.** If the agent's final answer cannot be read, the run is reported as failed. Reply in the session to try again.
- **Changes to `.github/workflows` fail.** Neither the workflow's token nor the App's token may push them (the App has no Workflows permission on purpose), so such a run ends as an error. Its closing message says so and carries the change as a patch to apply by hand (unless it is too large to show), or reply asking for the change without those files. Triage hands such a ticket to a person up front when it can tell.
- **A spec's pull request holds every ticket's changes.** It is one diff for the whole spec, merged ticket by ticket, so read it by merge commit. The PR body has the first sentence of each ticket's summary; the full summary is the Built comment on the ticket.
- **Pin the caller** to a release tag or a full commit SHA instead of `main` (step 6.4).


The designs are in [docs/superpowers/specs/2026-12-03-factory-architecture-design.md](superpowers/specs/2026-12-03-factory-architecture-design.md), [docs/superpowers/specs/2026-12-01-linear-implement-design.md](superpowers/specs/2026-12-01-linear-implement-design.md), and, for specs, [docs/superpowers/specs/2026-12-02-spec-implement-design.md](superpowers/specs/2026-12-02-spec-implement-design.md).

## Check a change end to end

`npm run e2e` runs real tickets through a branch of this repository on a test repository, and checks what a person used to check by hand. Run it on demand, and before you merge a change to how runs route, lock, merge or use the sandbox. It does not run in CI or in `npm test`.

```
npm run e2e -- --ref my-branch
npm run e2e -- --ref main --scenario single-ticket
```

For each scenario it prints `PASS` or `FAIL`, the Actions run and the pull request, and it exits with 1 if any scenario failed. The scenarios so far:

| Scenario | What it checks |
|---|---|
| `single-ticket` | A small ticket with no brief, delegated to the Foreman: triage finds it ready and the same job builds it. The job creates one sandbox (one install), logs `triage took`, `implement took`, `review took`, `pr took` and `Result: done`, and ends with the ticket In Review, an Agent Brief comment, and one open pull request authored by the App whose CI ran without approval and passed. |

Every scenario also downloads its run's log and fails if the ticket's title or description is in it.

**What it does to the test repository.** The caller workflow only runs from the default branch and `uses:` takes no expression, so the suite commits a caller pinned to `run.yml@<your ref>` to the test repository's default branch, and points it back at `main` when it ends: after a pass, a failure, Ctrl-C or SIGTERM. While it runs it holds a lock, the `e2e-suite-lock` branch, and a second suite run is refused before it changes anything. Creating that branch, and each caller commit, is a push, so workflows on the test repository that run on every push run then too. Hand tests on that repository clash with a suite run, so don't run both at once. A lock older than `E2E_LOCK_STALE_MINUTES` (180) is taken over. If the suite was killed outright, the refusal says how to free the repository by hand.

**What it leaves behind.** Each test ticket carries the marker label. At the end of each scenario, passed or failed, the suite closes the ticket's pull requests, deletes their branches, and deletes the ticket (Linear keeps deleted tickets in its trash for a while).

**What it costs.** Each scenario is a real run on the test repository: it uses the Owner's Claude subscription (the `CLAUDE_CODE_OAUTH_TOKEN` of that repository) and the repository's Actions minutes, and takes several minutes.

**Before the first run:**

1. Use a repository that is set up as in step 6, with the App secrets of step 6.5 and a CI workflow that runs on pull requests. `amitbaz/sandcastle-dummy` is one; a repository made only for the suite works the same.
2. In Linear, create a label that marks test tickets, for example `e2e-test`, and the test repository's `repo:` label (step 7).
3. Create a Linear personal API key in your Linear account settings, or use a person's OAuth token. This is a person's key, not the App's: it creates, delegates and deletes the test tickets.
4. Create a GitHub token for the test repository with Contents, Workflows, Pull requests and Actions set to Read and write. A fine-grained token limited to that repository is enough. Install the `gh` CLI.
5. Put the settings in `e2e.env` at the root of this repository. Git ignores it.

```
# The test repository and its caller
E2E_TARGET_REPO=owner/name
# E2E_CALLER_PATH=.github/workflows/factory.yml
# E2E_RESTORE_REF=main

# Linear: the team key, the marker label, and the test repository's label as you typed it
E2E_LINEAR_TEAM=ENG
E2E_MARKER_LABEL=e2e-test
# E2E_REPO_LABEL=repo:owner/name

# The Foreman: its Linear user (name or id) and the App's GitHub bot login, the expected PR author
E2E_FOREMAN=Hopper
E2E_APP_BOT=your-app-slug[bot]

# Secrets
E2E_LINEAR_API_KEY=
E2E_GITHUB_TOKEN=

# Limits, in minutes
# E2E_RUN_TIMEOUT_MINUTES=60
# E2E_CI_TIMEOUT_MINUTES=30
# E2E_LOCK_STALE_MINUTES=180
```

If anything is missing, the suite names it and stops before it changes the test repository. It also stops first if the team, either label or the Foreman's Linear user cannot be found. If the Foreman is not found by name, set `E2E_FOREMAN` to its Linear user id.
