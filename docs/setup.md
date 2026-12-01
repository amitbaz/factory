# Setup

You need a GitHub account, a Cloudflare account (free is enough), a Linear workspace where you can create apps, and Claude Code with a Pro or Max plan. Do the steps in order. Replace `YOURNAME`, `YOURSUBDOMAIN` and `owner/name` where they appear; nothing else in the links needs changing.

You will need `node`, `npm`, `openssl` and the GitHub CLI (`gh`, signed in) on your computer.

## 1. Create the GitHub App

The worker uses this App to tell your repository that a ticket was delegated. It is the only thing that can do that, so the App is also the list of repositories the factory may work on.

1. Open this link and click **Create GitHub App**:

   https://github.com/settings/apps/new?name=factory-YOURNAME&url=https://github.com/amitbaz/factory&public=false&webhook_active=false&contents=write

   (App names are unique across GitHub, so put your own name in place of `YOURNAME`. The link sets the webhook off and the Contents permission to Read and write. Leave everything else.)
2. On the App's page, write down the **App ID**.
3. Scroll to **Private keys**, click **Generate a private key**, and keep the downloaded `.pem` file for step 4.
4. Click **Install App** in the left menu, install it on your account, choose **Only select repositories**, and pick the repositories you want the factory to work on. Only those can ever receive a run.

## 2. Deploy the worker to Cloudflare

From a clone of this repository:

1. `npm ci`
2. `npx wrangler login` and approve in the browser.
3. `npx wrangler deploy`. If it asks you to choose a `workers.dev` subdomain, pick one. It prints the worker's address, `https://factory.YOURSUBDOMAIN.workers.dev`. Write down `YOURSUBDOMAIN`.

A subdomain you have only just created or changed can take a few minutes before its certificate works. If Linear says it cannot reach the address in the next step, wait and try again.

## 3. Create the Linear app

1. Open this link (you must be a workspace admin):

   https://linear.app/settings/api/applications/new?distribution=private&developer.name=YOURNAME&oauth.client_name=factory&oauth.client_uri=https%3A%2F%2Fgithub.com%2Famitbaz%2Ffactory&oauth.grant_types=authorization_code&oauth.grant_types=client_credentials&webhook.enabled=true&webhook.url=https%3A%2F%2Ffactory.YOURSUBDOMAIN.workers.dev&webhook.resourceTypes=AgentSessionEvent

   It fills in the app name `factory`, turns on client credentials, and points the webhook at your worker with **Agent session events** ticked. Check those three and save.
2. Write down the **Client ID**, the **Client secret** and the **Webhook signing secret**.

## 4. Give the worker its five secrets

Run each command from the repository folder. Each asks you to paste the value.

```
npx wrangler secret put LINEAR_WEBHOOK_SECRET     # Linear webhook signing secret
npx wrangler secret put LINEAR_CLIENT_ID          # Linear client ID
npx wrangler secret put LINEAR_CLIENT_SECRET      # Linear client secret
npx wrangler secret put FACTORY_APP_ID            # GitHub App ID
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

It prints `INSTALLED`. The app `factory` can now be picked as a ticket's delegate.

Do not request a token with a different list of scopes later: Linear then cancels the app's existing tokens.

## 6. Set up each repository

Do this once for every repository you installed the GitHub App on. In a clone of it:

1. Copy [`examples/implement-ticket.yml`](../examples/implement-ticket.yml) to `.github/workflows/implement-ticket.yml` in the repository and commit it **to the default branch**. A workflow that is not on the default branch is not started.
2. Add three secrets. Each command asks for the value:

   ```
   gh secret set LINEAR_CLIENT_ID
   gh secret set LINEAR_CLIENT_SECRET
   gh secret set CLAUDE_CODE_OAUTH_TOKEN
   ```

   The first two are the values from step 3. For the third, run `claude setup-token`, sign in, and copy the token it prints as **one line**. A token pasted across two lines does not work.
3. On GitHub open the repository's **Settings > Actions > General**, scroll to **Workflow permissions**, and tick **Allow GitHub Actions to create and approve pull requests**. Save.
4. The caller points at `amitbaz/factory/.github/workflows/implement.yml@main`. Change `@main` to a release tag (for example `@v1.0.0`) so a later change to this repository cannot alter what runs in yours.

## 7. Create the labels in Linear

In your Linear workspace create two labels:

- `ready-for-agent`
- `repo:owner/name`, with your repository in place of `owner/name`, for example `repo:amitbaz/my-app`. Type it exactly like that. Linear shows it as a group called `repo` with `owner/name` inside; that is expected.

Make one `repo:` label for each repository.

## 8. Try it

1. Create a ticket in a team that has the Todo state. Give it the labels `ready-for-agent` and `repo:owner/name`, and a clear description of what to build.
2. Set its **Delegate** to `factory`. The ticket must be created and saved first. Linear tells no one about a ticket still being written.
3. A session opens on the ticket. After a few seconds it says the repository was asked to start, then the ticket moves to In Progress with a link to the run, which you can follow in the repository's Actions tab.

## What happens

| Situation | Result |
|---|---|
| All conditions met | The ticket moves to In Progress, the session links to the run. |
| Something is missing (not Todo, no `ready-for-agent`, no or two `repo:` labels, App not installed on that repository) | No run. The session says what is missing. Fix it and reply in the session to check again. |
| The agent finished | A pull request is opened, the ticket moves to In Review, the session links to the PR. |
| The agent has a question | No PR. The question appears in the session and the ticket returns to Todo. Reply to start a new run that includes your answer. |
| The run crashed or timed out, or made no commits | The session shows an error with the run link, and the ticket returns to Todo. Commits made so far are pushed to the branch. Reply in the session to try again. |
| You delegate again or reply while a run is going | The new run waits and does not start by itself. |
| You stop the session, take the ticket off `factory` or move it away from In Progress | The run stops within about a minute, no PR is opened, and the session says so. |

## Before you rely on it

- **Read the diff before you approve CI.** A pull request opened by the factory does not run your CI until someone with write access approves it. That is on purpose: the agent can change files that CI runs. Read what changed first.
- **Keep deploy tokens and other powerful secrets out of jobs that run on pull requests.** Anything a pull request's CI can read, a pull request's code can read.
- **The agent's network is open.** The sandbox hides your other files and every secret except the Claude token, but an agent following instructions planted in a ticket could still send the repository's code, or that token, to the internet. This is a known, accepted risk. Delegate only tickets you trust, and remember that anyone in the Linear workspace who can delegate can start a run.
- **A malformed result fails the run.** If the agent's final answer cannot be read, the run is reported as failed. Reply in the session to try again.
- **Changes to `.github/workflows` fail.** The workflow's token may not push them, so such a run ends as an error.
- **Pin a release tag** in the caller instead of `main` (step 6.4).

The design is in [docs/superpowers/specs/2026-12-01-linear-implement-design.md](superpowers/specs/2026-12-01-linear-implement-design.md).
