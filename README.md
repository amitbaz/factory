# Hopper

**The code for a software Factory you run yourself, on your own accounts. Its Foreman, Hopper, turns a Linear ticket into a GitHub pull request.**

Meet Hopper, the Foreman of your very own software Factory. Hand Hopper a Linear ticket, put on your hard hat, and come back to a pull request. The Stations hum, the Line moves, and nobody leaves a mess on the floor.

Hopper runs the Factory, and you own it. A quick tour of the org chart:

- **The Factory** is the whole plant: a Cloudflare worker, a GitHub Actions workflow and Claude Code agents, all on your own GitHub, Cloudflare, Linear and Claude accounts. It belongs to you, the **Owner**. Nothing is shared or hosted for you.
- **Hopper** is the **Foreman**, a persona that runs the Factory for you. Hopper takes your **Order** in Linear, puts it on the right **Line**, sets the **Stations** to work, and talks with you in the Order's Linear **Session**. In Linear, Hopper is the app you delegate to: `Hopper` is its default name, and you can call yours something else.
- **The Stations** are the specialists on the floor. Each one runs Claude Code in a sandbox on a GitHub Actions runner, does one job and hands back a typed result. Only the Foreman writes to Linear.

Why run your own Factory:

- **Your floor, your rules.** The work runs on your runner, your worker and your Claude plan, in the repository you label.
- **Hopper asks before building something big.** Triage stops at a **Decision Gate** with a question or a design proposal, and you reply in the Session.
- **A whole Spec ships as one pull request.** Give Hopper a parent issue with sub-issues and they are built in Waves, merged together, and delivered in one pull request.

It is not for you if you want a hosted service, or if open network access for the agent is a deal-breaker (see the trust note below).

**Status:** early and under active development; target repositories call the workflow at `@main` until a release tag exists. [docs/verify-first.md](docs/verify-first.md) lists what is proven on real services, what is untested, and the known issues.

## How it works

Beep boop, here is the floor plan. An Order travels from Linear to your repository and comes back as a pull request:

```mermaid
flowchart LR
    A["Linear<br/>delegate an Order to Hopper"] -->|webhook| B["Worker<br/>(Cloudflare)"]
    B -->|repository_dispatch<br/>factory-run| C["Your repository<br/>factory.yml → run.yml"]
    C --> D{"Foreman<br/>selects a Line"}
    D -->|Ticket| E["ship-ticket"]
    D -->|Spec| F["ship-spec"]
    E --> G["Pull request<br/>→ In Review"]
    F --> G
```

The Factory starts a **Run** for an Order that:

- has exactly one `repo:owner/name` label, naming the target repository,
- is in **Todo**, **Backlog**, **Triage** or **In Review**,
- is delegated to `Hopper`, or mentions `@Hopper` while it has no delegate.

A Ticket inside a Spec also waits for its blockers. [docs/setup.md](docs/setup.md#what-happens) lists every case and what Hopper says about it.

Hopper then puts the Order on a Production Line:

| Line | Order | Stations | Delivers |
| --- | --- | --- | --- |
| `ship-ticket` | A single Ticket | `triage` → `implement` | One pull request, and the Ticket moves to In Review |
| `ship-spec` | A Spec (a parent issue with open sub-issues) | Waves of `plan` (for two or more Tickets) → parallel `triage` + `implement` → `merge` | One pull request for the whole Spec |

`triage` pauses at a Decision Gate when it needs information, when the change needs a design proposal, or when the Ticket is labelled `design`. It is skipped when the latest triage comment is an Agent Brief and the Ticket has no `design` label. Reply in the Session to answer or approve, and the next Run picks up from there.

> [!IMPORTANT]
> Ticket text is treated as untrusted. The sandbox receives the repository and the Claude token only, prompts are passed inline, and logs carry fixed step names rather than anything from a Ticket. The agent's network is open, so an agent following instructions planted in a Ticket could send the repository's code or the Claude token to the internet. Delegate only Tickets you trust. See the invariants in [CLAUDE.md](CLAUDE.md) and the risks in [docs/setup.md](docs/setup.md#before-you-rely-on-it).

## What you need

Every Foreman needs a toolbox. Yours holds:

- A **GitHub** account, with a GitHub App you create (the worker's key to start Runs)
- A **Cloudflare** account to host the worker (the free plan is enough)
- A **Linear** workspace where you can create apps, with an app you create (named `Hopper` by default)
- **Claude Code** on a Pro or Max plan, for the agent's token
- **Node 24 or newer**, `npm`, `openssl` and the **GitHub CLI** (`gh`, signed in) on your computer, for setup

## Get started

Clock in here. You set up the Factory once, then add each repository you want Hopper to work in:

1. Follow [docs/setup.md](docs/setup.md). It links straight to the pages that create the apps.
2. Create a Ticket with the label `repo:owner/name` and a description of what you want.
3. Set its **Delegate** to `Hopper`, or mention `@Hopper` in a comment on it.
4. Follow the Run from the Session or from your repository's Actions tab.

## Documentation

| Document | What's in it |
| --- | --- |
| [GLOSSARY.md](GLOSSARY.md) | Domain vocabulary: Factory, Owner, Foreman, Order, Line, Station, Run, Session, Decision Gate |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Execution flow, module boundaries, locks and `run-state.json` |
| [docs/setup.md](docs/setup.md) | GitHub App, worker, Linear app and target repository setup |
| [docs/verify-first.md](docs/verify-first.md) | What is proven on real services, what is untested, and known issues |
| [CLAUDE.md](CLAUDE.md) | Development commands and the invariants that hold the trust model together |
