# Research: Hopper's architecture against the field, and what it costs

2026-12-04. Input for BAZ-153, BAZ-154 and BAZ-155, and for a wider question: can Hopper's shape (a Cloudflare worker in front of GitHub Actions runs, paid for by the target repo and a Claude subscription) be cheaper than competitors without being worse?

Facts are sourced. **[I]** marks an inference. **[M]** marks something measured on `sandcastle-dummy`. Follows `2026-12-03-hopper-communication.md`, which covers voice and Linear's agent surface.

## Bottom line

1. **The deterministic factory is not why Hopper feels lifeless.** Competitors feel alive because of what surrounds their agent:
   - a quick acknowledgement;
   - the real work streamed into the session;
   - replies that reach the agent while it works.

   None of them puts a cheap model in front as the "face". Hopper's stations, gates and typed outputs are a quality and cost strength worth keeping.
2. **GitHub Actions is not what makes Hopper slow.** Infrastructure costs about 25 s per job **[M]**; the minutes are agent time.
3. **Hopper is a free, open-source tool that runs on each person's own Claude subscription** (decided 2026-12-04). A paid product later must not be blocked, but it doesn't drive the design. Options are judged by quota and setup effort: no new secret or paid service for each factory.
4. **Hopper's edges, beyond being free:**
   - the code and credentials never leave the customer's GitHub;
   - no markup on tokens;
   - fewer tokens per delivered PR, through cheap stations, triage that stops bad orders, and no repeated installs;
   - the factory's structure as a quality lever.
5. **The spike (section 8) showed the agent side of steering and lingering works.**
   - A session resumes inside the live sandbox in about 2 s, with nothing copied out.
   - A hook delivers a message after the current tool call.
   - Linear delivered a reply made through the API at once, mid-turn.
   - Linear's web app holds a typed reply until the turn ends, unless the person presses Send.
   - So by default a reply reaches Hopper at a `response`.

## 1. Hopper today

```
Linear ──webhook──▶ Worker (Cloudflare, <5 s, no model) ──repository_dispatch──▶ Actions job in target repo
                                                                                 └─ per station: new bwrap sandbox → install → Claude Code (subscription token)
```

Measured on `sandcastle-dummy` (runs 47174517575 and 47127843184, 2026-12-03) **[M]**:

| Segment | Time |
|---|---|
| Worker: webhook to dispatch | 0.5–3.1 s (`verify-first.md`) |
| Job created to job started | ~2 s |
| Checkout and factory setup | 20–25 s |
| Triage | 18 s to 4 min 21 s |
| Implement | 55 s to several minutes |
| Spec merge job, whole job | ~55 s |

A tiny repo hides one cost. `src/main.ts:88` calls sandcastle's `run()` once per station. Each call builds a new sandbox and runs the install hook again (`onSandboxReady`, capped at 15 min). So a ticket run installs the target repo twice: once for triage and once for implement. Sandcastle's `createSandbox()` returns a sandbox that can run several agents.

## 2. How others build it

| Pattern | Who | Who pays for compute |
|---|---|---|
| Vendor-run machine | Codex cloud, Cursor, Devin, Linear's own agent, Tembo, Copilot cloud sandbox, Factory | The vendor, billed back |
| Customer's CI runner | Copilot (Actions mode), `claude-code-action`, gh-aw, **Hopper** | The customer (Actions minutes) |
| Always-on process on the customer's machine | Cyrus, Cursor self-hosted, Factory Remote Control | The customer (a machine that's always on) |
| Agent loop in the vendor cloud, execution on the customer's machines | Devin Outposts | Split |

Common traits:

- **Pricing has converged** on tokens at API rates plus metered sandbox time:
  - Copilot since 2026-06 ([GitHub](https://github.blog/news-insights/enterprise-news/github-copilot-is-moving-to-usage-based-billing/));
  - Linear's agent, which uses Claude Code or Codex, has no token markup, and costs $0.03125 per 5 minutes on its smallest sandbox ([Linear](https://linear.app/docs/ai-credits.md));
  - Tembo ([docs](https://docs.tembo.io/resources/pricing.md));
  - Codex credits ([OpenAI](https://developers.openai.com/codex/pricing)).

  Units per task (Devin ACUs, Copilot premium requests) are fading out.
- **Warm starts are how they make follow-ups fast:**
  - Codex caches containers for 12 h ([env docs](https://developers.openai.com/codex/cloud/environments)).
  - Tembo keeps the sandbox alive for 1–10 min after a run ([docs](https://docs.tembo.io/features/sandbox/overview.md)).
  - Cursor keeps "pre-warmed copies of active Builds ready" ([docs](https://cursor.com/docs/cloud-agent/builds)).
  - Devin and Jules boot from snapshots.

  On Actions only caching exists. Copilot's `copilot-setup-steps.yml` is the model to copy.
- **Steering a running agent:**
  - Copilot picks a message up after the current tool call ([changelog](https://github.blog/changelog/2025-10-28-a-mission-control-to-assign-steer-and-track-copilot-coding-agent-tasks/)). This works on Actions too, so the platform does not prevent steering.
  - Cyrus injects follow-ups into the live Claude session through streaming input (`EdgeWorker.ts`, `ChatSessionHandler.ts`).
  - Cursor steers through a **new @mention**, not a session reply ([docs](https://cursor.com/docs/integrations/linear)).
  - `claude-code-action` and gh-aw start a fresh run per mention **[I]**.
- **Small models are routers, never the voice:**
  - `claude-code-action` uses Haiku to classify comments;
  - gh-aw has `router/economy` for triage and says "the cheapest run is the one that never starts the agent" ([gh-aw](https://github.github.com/gh-aw/reference/cost-management/));
  - Cyrus can pick Haiku by label.
- **Quality per dollar:** Jules's planning critic cut task failures by 9.5% for a little extra planning time ([changelog](https://jules.google/docs/changelog)). That supports gated stages.
- **The market:**
  - Jules closes on 2026-12-31 and Charlie Labs is shutting down.
  - Linear now sells its own coding agent, so the plain "agent inside Linear" space is getting crowded.

## 3. What it costs

### Compute is cheap for everyone

| | Cost |
|---|---|
| Actions, standard runner, public repo | Free |
| Actions, private repo | $0.006/min Linux, which includes a $0.002/min platform charge since 2026-01. Monthly allowance: $12 on Free (≈2,000 min), $18 on Pro or Team ([GitHub](https://docs.github.com/en/billing/concepts/product-billing/github-actions)) |
| Linear's sandbox, small | $0.03125 per 5 min |
| Depot's estimate for one Claude session | ~$0.04 runner cost per 5 min |

A 10-minute run costs cents anywhere. Compute is not where the money is.

### Tokens are where the money is

Claude list prices per million tokens ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)):

| Model | Input | Cache hit | Output |
|---|---|---|---|
| Opus 5.5 | $4 | $0.20 | $20 |
| Sonnet 5.5 | $2 | $0.10 | $10 |
| Haiku 5.5 (prompts up to 100k tokens) | $0.10 | $0.01 | $0.50 |

What a Hopper station costs at these rates is **not measured**. The stream-json `result` event carries `total_cost_usd` and usage, as a list-price estimate even under subscription auth ([headless](https://code.claude.com/docs/en/headless.md), [cost tracking](https://code.claude.com/docs/en/agent-sdk/cost-tracking.md)). Recording it per station is the first measurement to make. A conversational reply on Haiku reading about 20k tokens costs about $0.003.

### The subscription is a personal edge, not a product edge

From [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md), checked verbatim:

> Developers building products or services that interact with Claude's capabilities … should use API key authentication … Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens.

> Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK.

What this means:

- **A person running their own factory with their own token in their own repo is the documented path.** `claude-code-action` documents `CLAUDE_CODE_OAUTH_TOKEN` for CI ([docs](https://code.claude.com/docs/en/github-actions.md)). Hopper never sees the token today, and that must stay true.
- **Hopper sold as a service would need API keys.** Then tokens cost what they cost everyone else.
- **A team sharing one person's token is outside "individual usage."**
- **Throughput is capped.** Subscription limits come in 5-hour and weekly windows, shared with claude.ai chat ([support](https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan)).

### Where Hopper can still be cheaper without being worse **[I]**

1. **No markup.** The customer pays the provider and GitHub directly.
2. **The right model per station.** Use Sonnet or Haiku where Opus isn't needed (triage on Sonnet is BAZ-118, untested).
3. **Triage turns bad orders away** before the expensive implement step (needs-info, wontfix, human). gh-aw's "cheapest run never starts" principle.
4. **One sandbox per run** instead of one per station.
5. **Cache dependencies** the way `copilot-setup-steps` does.
6. **Measure per station** with `total_cost_usd`, so these claims are numbers.

## 4. What makes an agent feel alive, and which parts need a model

| Signal | Needs a model? | Hopper today | Way in |
|---|---|---|---|
| Acknowledges within seconds, in its own voice | No | A `thought` from the worker | Done; BAZ-152 voice |
| Shows the real work | No | Silent for minutes | Sandcastle 0.16.1 `logging.onAgentStreamEvent` sends text and tool calls as they happen, in log-to-file mode, the mode `main.ts` already uses (BAZ-153) |
| Understands the message (question or request) | Yes, small | Every message runs the full pipeline | Haiku router, or a triage `answer` outcome (BAZ-154) |
| Answers questions from what was done | Yes, the agent that did it | Not possible | Resume the session that did the work |
| Can be reached while working | No | A reply waits until the run ends | Section 5 |
| Remembers across runs | No | Comments and the brief only | Session activities, or a resumed session |

Only "understands the message" calls for a new model at the front. Everything else is plumbing, or the same agent kept around longer.

A cheap model as the face has three limits:

1. **It didn't do the work, so it will make up reasons.** It may answer only from artifacts (brief, triage notes, PR, session activities) and must hand off otherwise.
2. **It needs an API key in the worker.** That means a new secret, a new setup step and a bill, though only cents a month.
3. **It reads untrusted text in the process that holds the Linear client secret and the GitHub App key.** Its only outputs can be text to the session and a choice from fixed routes, which the existing conditions then check.

## 5. Constraints found

**Linear: a reply made through the API is not held** (spike, section 8).
- The schema says: "a response completes the turn unless it has the continue signal … an elicitation waits for user input" ([schema](https://raw.githubusercontent.com/linear/linear/master/packages/sdk/src/schema.graphql)).
- The 2026-11 changelog mentions "queued messages to coding agents" ([changelog](https://linear.app/changelog.md)).
- A thread reply made through the API while the turn was open became a `prompt` activity at once, and the worker answered it within a second **[M]**.
- The hold is in **Linear's web app** **[M]**. While the agent's turn is open, a typed reply waits above the input with **Send** and **✕** buttons, and nothing reaches the server. Pressing Send delivers it at once.
- So a reply typed while Hopper works arrives when the turn ends (a `response`), unless the person presses Send.

**Claude Code: mid-run input is possible** ([hooks](https://code.claude.com/docs/en/hooks.md)).
- A `PostToolUse` hook can return `hookSpecificOutput.additionalContext` (up to 10,000 characters), which the model sees with the next tool result. That's the same moment Copilot picks up a message.
- A `Stop` hook can return `decision: "block"` with a reason to keep the agent going.
- Anthropic provides no inbox, so we supply one: `watch.ts` writes new messages to a file inside the sandbox.
- Streaming input (`--input-format stream-json`) is the alternative. Sandcastle passes the prompt as an argument and does not support it.

**Resume needs the session file in the same filesystem.**
- The file is `~/.claude/projects/<cwd>/<id>.jsonl` ([sessions](https://code.claude.com/docs/en/sessions.md)).
- Sandcastle's `resumeSession` expects it on the host, which conflicts with `captureSessions: false`, the setting that closes the symlink copy-out path.
- Resuming inside the live sandbox avoids copying anything out. Confirmed by the spike (section 8).

**GitHub Actions.**
- Jobs run at most 6 h on hosted runners. Free plan: 20 concurrent jobs ([limits](https://docs.github.com/en/actions/reference/limits)).
- Job starts were degraded in most months of 2026: in March 95% of runs failed to start within 5 min; in October 3 h 45 min of job-assignment failures. Dispatches were 6–30 min late during our own spec tests.
- A dispatch that never starts is a case to handle: the worker should post an error after a timeout.

**Cloudflare free plan** ([limits](https://developers.cloudflare.com/workers/platform/limits/)).
- 10 ms CPU per request (waiting on `fetch` doesn't count) and 50 subrequests per request.
- `waitUntil` can run up to 30 s after the response.
- Durable Objects (SQLite, with alarms) and Queues are on the free plan.
- A Haiku call plus a Linear post fits. A Durable Object per session could hold queued messages and run a watchdog.

## 6. Options

Rough numbers **[I]** until measured.

| Option | First real answer | Cost per message | New setup | Security surface |
|---|---|---|---|---|
| **A.** Today's machinery: template ack, then a full run | 1–5 min | One run | None | Unchanged |
| **B.** Light Actions job: no sandbox install, Haiku or Sonnet on the subscription, answers from artifacts | ~30–60 s | Subscription quota | None | A read-only agent on the runner |
| **C.** Front desk in the worker: Haiku on an API key, through `waitUntil` | ~3–5 s | ~$0.003 | Claude API key secret | A model beside the Linear and GitHub keys, so text-only with fixed routes |
| **D.** Linger: the job stays up N min after the closing message and resumes the same session for follow-ups | Seconds, with full context | Free on public repos; minutes on private | None | Resume inside a live sandbox; the run holds the repo's queue while it lingers |
| **E.** Steer mid-run: `watch.ts` writes an inbox, a hook injects it | After the next tool call, if Linear delivers | None | None | Inbox text is untrusted input to an agent that has write tools, the same as the ticket today |
| **F.** Station boundaries as turn boundaries: post a `response` (or `continue`) between stations so queued replies arrive | At the next station | None | None | Unchanged |

These combine. **A + F + E** covers BAZ-154 with no new infrastructure, if Linear behaves as inferred. **D** is the cheapest way to fast, informed follow-ups, and it's something vendor-VM products pay real money for. **C** is the only option that needs a new credential; it's worth it only if B and D are too slow in practice.

Independent of all this, **one sandbox per run** and **dependency caching** cut latency and minutes on every run.

## 7. Open questions, in the order they decide things

1. **Progress versus replies.** A reply typed in the UI waits for a `response`, but every `thought` or `action` keeps the turn open. Live progress (BAZ-153) therefore keeps replies held for a whole station. Is a `response` at each station boundary (F) enough, or should progress be posted differently?
2. **`total_cost_usd` per station** on a real ticket and a spec. The field is present under subscription auth (section 8); it needs recording in a real run.
3. **Install time on a real-size repo**, and what `createSandbox()` saves.
4. **Linger and the repo queue.** How long may a run linger, given that it holds the queue?

Settled: Hopper stays a free tool on the subscription. That rules out option C for now, since it would add a second credential to every factory.

## 8. Spike results (2026-12-04, `sandcastle-dummy` branch `spike-155`, Linear BAZ-164)

### Sandbox

Run [47341756378](https://github.com/amitbaz/sandcastle-dummy/actions/runs/47341756378): one `createSandbox()` with `bwrap()` and `claude-haiku-5-5`.

| Check | Result |
|---|---|
| `createSandbox()` with no install hook | 0.5 s |
| `sandbox.run()` with `onAgentStreamEvent` | **pass**. First event after 0.7 s; 14 events; tool calls came through as they happened (`Bash` at 2.4 s and 2.6 s) |
| `total_cost_usd` under subscription auth | **present**. $0.002 for that run, read from the raw `result` line |
| Session file stays in the sandbox's home with `captureSessions: false` | **pass**. One `.jsonl` under `~/.claude/projects` inside the sandbox; nothing copied to the host |
| Resume in place: `sandbox.exec("claude -p --continue …")` | **pass**. Answered the codeword from the earlier run in **2.1 s** |
| A fresh `claude -p` for comparison | 1.9 s, so resuming adds almost nothing |
| `PostToolUse` hook reading an inbox file the host writes mid-run | **pass**. The message was written at 15 s and arrived with the second `sleep 6` tool result. The agent quoted it exactly and did what it asked (`echo STEERED`) |

Factory setup (Node, Claude Code, bwrap) took 20 s. The dummy has no install step, so install time on a real repo is still unmeasured.

### Linear

Run [47341761319](https://github.com/amitbaz/sandcastle-dummy/actions/runs/47341761319). The app opened a session on BAZ-164 with `agentSessionCreateOnIssue`; a person's messages were sent through the Linear API (MCP), not the UI.

| Check | Result |
|---|---|
| A session the app creates itself | Sends `created` to the worker, which answered in 1.2 s (the conditions checklist) |
| A thread reply while the app's `thought` keeps the turn open | **Delivered at once**: a `prompt` activity 0.2 s after the comment, and the worker's answer 1 s after it. Not held |
| `response` with `signal: continue` | Status stays `active`; the body shows as a comment in the thread |
| A plain `response` | Status becomes `complete`; a later `thought` makes it `active` again |
| A new top-level @mention while the turn is open | **Opens a new session** in a new thread (the worker answered there in 1.2 s). It does not reach the open session |
| A reply typed in Linear's UI while the turn is open (run [47343167532](https://github.com/amitbaz/sandcastle-dummy/actions/runs/47343167532)) | **Held in the web app**: shown above the input with Send and ✕, while the session says "Thinking…". No comment existed on the server |
| Pressing Send on that held reply | **Delivered at once**: comment at 13:27:07.775, the worker answered at 13:27:08.429 |
| One @mention next to an open session | The ticket shows several session cards, and a person can't tell which one Hopper is listening to (Amit, by eye) |

### What this changes

- **D (linger) is feasible.** The sandbox keeps the session; a follow-up resumes it in about 2 s, with nothing copied out.
- **E (steering) is feasible on the agent side.** The hook inbox works, and messages arrive after the current tool call, as in Copilot.
- **BAZ-153 needs no log tailing.** `onAgentStreamEvent` gives tool calls within a second.
- **F (turn boundaries) is needed.** By default a typed reply arrives only at a `response`. Steering mid-station also needs the person to press Send.
- **A mention is not a way to steer.** It opens a separate session, so anything that steers must look at the issue's sessions, not one session id.
