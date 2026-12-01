# Probes (throwaway)

Two probes. Delete both after the results go in `docs/verify-first.md`.

## Probe A: GitHub runner (Verify first 2, 3, 5)

Files: `.github/workflows/probe.yml` (reusable), `caller-example.yml`, `pr-ci-example.yml`.

1. Push branch `implement-ticket` of `amitbaz/factory`. The repo must be public, or allow access from other repos in its Actions settings.
2. In a throwaway target repo, commit to the default branch: `caller-example.yml` as `.github/workflows/probe.yml`, and `pr-ci-example.yml` as `.github/workflows/ci.yml`.
3. Target repo secret `CLAUDE_CODE_OAUTH_TOKEN` (output of `claude setup-token`). Tick Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests".
4. Actions tab > Probe > Run workflow.
5. Look for: the job log prints `skill: ...` and `commits: 1` (items 2, 3); a PR "Probe: hello.txt" appears and its `CI` run waits for approval (item 5).
6. Before a rerun: close the PR, delete branch `probe/run`.

## Probe B: Linear worker (Verify first 1, 4, 6)

Files: `worker.ts`, `wrangler.jsonc`. All commands run from the repo root.

### Setup

1. GitHub App: open https://github.com/settings/apps/new?name=factory-YOURNAME&url=https://github.com/amitbaz/factory&public=false&webhook_active=false&contents=write (sets Contents = Read and write, no webhook). Install it on the throwaway target repo only. Note the App ID. Generate a private key (`key.pem`), then convert it:
   `openssl pkcs8 -topk8 -nocrypt -in key.pem -out key-pkcs8.pem`
2. Deploy once to get the URL:
   `npx wrangler deploy -c probe/wrangler.jsonc`
   (prints `https://factory.<you>.workers.dev`)
3. Linear: open https://linear.app/settings/api/applications/new?distribution=private&developer.name=YOURNAME&oauth.client_name=factory&oauth.client_uri=https%3A%2F%2Fgithub.com%2Famitbaz%2Ffactory&oauth.grant_types=authorization_code&oauth.grant_types=client_credentials&webhook.enabled=true&webhook.url=https%3A%2F%2Ffactory.YOURSUBDOMAIN.workers.dev&webhook.resourceTypes=AgentSessionEvent (app `factory`, client credentials on, webhook URL, agent session events). Copy the webhook signing secret, client ID and client secret.
4. Secrets (each prompts for the value; for the key, redirect the file):
   ```
   npx wrangler secret put LINEAR_WEBHOOK_SECRET -c probe/wrangler.jsonc   # Linear webhook signing secret
   npx wrangler secret put LINEAR_CLIENT_ID -c probe/wrangler.jsonc        # Linear app client ID
   npx wrangler secret put LINEAR_CLIENT_SECRET -c probe/wrangler.jsonc    # Linear app client secret
   npx wrangler secret put FACTORY_APP_ID -c probe/wrangler.jsonc          # GitHub App ID
   npx wrangler secret put FACTORY_APP_PRIVATE_KEY -c probe/wrangler.jsonc < key-pkcs8.pem
   npx wrangler secret put PROBE_REPO -c probe/wrangler.jsonc              # owner/name of the throwaway repo
   ```
5. Install the app with client credentials only (this is Verify first 1; do NOT use the OAuth "install" link). Run locally with your own values:
   ```
   curl -s https://api.linear.app/oauth/token \
     -d grant_type=client_credentials -d 'scope=read,write,app:assignable,app:mentionable' \
     -d client_id=$LINEAR_CLIENT_ID -d client_secret=$LINEAR_CLIENT_SECRET
   ```
   A JSON `access_token` means it worked.
6. In a test team, create a label `repo:owner/name` by typing it in the UI and also a `ready-for-agent` label. Put the `repo:` label on the ticket you delegate.
7. Watch logs in a second terminal: `npx wrangler tail factory --format json`

### Run

1. Delegate a ticket (with the label) to `factory`. Look for:
   - Item 1: a log line `"action":"created"` arrives at all. If delegation is refused or nothing arrives, record that.
   - Item 4: lines `linear token`, `linear ticket`, `github installation`, `github token`, `github dispatch`, `linear activity`, each with `status` and `ms`, then `totalMs`. Sum must be under 5000. Note `webhookAgeMs` too. Delegate once after the worker has been idle for a few minutes to catch a cold start.
   - The target repo's Actions tab: no workflow listens for `probe-ticket`, so there is no run; the dispatch just needs status 204.
   - The `labels` line: record how `repo:owner/name` is stored (`name`, `parent`).
   - The session shows a "probe: dispatched" thought.
2. Stop: in the session click "Send stop request". Look for a `prompted` line with `signal` (expect `stop`) and the `session` line printing `status`, `dismissedAt` and activity `signal`s. Record which field shows it.
3. Dismiss a second session (delegate again, then dismiss it). A dismissal may send no webhook. Copy that session's id from its `created` log line (`sessionId`), then query it:
   ```
   TOKEN=$(curl -s https://api.linear.app/oauth/token \
     -d grant_type=client_credentials -d 'scope=read,write,app:assignable,app:mentionable' \
     -d client_id=$LINEAR_CLIENT_ID -d client_secret=$LINEAR_CLIENT_SECRET | jq -r .access_token)
   curl -s https://api.linear.app/graphql -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
     -d '{"query":"{ agentSession(id: \"SESSION_ID\") { status dismissedAt activities(last: 10) { nodes { signal content { __typename } } } } }"}' | jq
   ```
   Record which of `status`, `dismissedAt` and `activities` changed.
4. Keep the worker: the real one is deployed over it, at the same URL. Delete its PROBE_REPO secret then.
