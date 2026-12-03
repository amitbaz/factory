<div align="center">

# Hopper

**Delegate a Linear issue, get a GitHub pull request.**

[![Node.js 24](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![GitHub Actions](https://img.shields.io/badge/GitHub-Actions-2088FF?logo=githubactions&logoColor=white)](https://docs.github.com/actions)
[![Linear](https://img.shields.io/badge/Linear-agent-5E6AD2?logo=linear&logoColor=white)](https://linear.app)
[![Claude Code](https://img.shields.io/badge/Claude-Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)
[![Sandcastle](https://img.shields.io/badge/sandbox-Sandcastle-E5B567)](https://github.com/mattpocock/sandcastle)

[How it works](#how-it-works) • [What you need](#what-you-need) • [Get started](#get-started) • [Documentation](#documentation)

</div>

Hopper is a software **Factory** you run yourself. Delegate a Linear Ticket or Spec to its **Foreman** (named **Hopper** by default) and it comes back as a pull request. Claude Code **Stations** do the work in a sandbox on a GitHub Actions runner, while the Foreman coordinates the **Line** and reports progress, questions and the result in the Linear **Session**.

> [!NOTE]
> Each person runs their own Factory, with their own GitHub, Cloudflare, Linear and Claude accounts. Nothing is shared or hosted for you.

## How it works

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

The Factory takes an **Order** that is:

- labelled `repo:owner/name`,
- in **Todo**, **Backlog** or **Triage**,
- delegated to `Hopper`.

The Foreman then routes it onto a Production Line:

| Line | Order | Stations | Delivers |
| --- | --- | --- | --- |
| `ship-ticket` | A single Ticket | `triage` → `implement` | One pull request, Ticket moves to In Review |
| `ship-spec` | A Spec (parent issue with open sub-issues) | Waves of `plan` → parallel `triage` + `implement` → `merge` | One pull request for the whole Spec |

`triage` pauses at a **Decision Gate** with a design proposal when the change is non-trivial or the Ticket is labelled `design`, and is skipped when the Ticket already has an approved Agent Brief. Reply in the Session to approve or ask for changes, and the next **Run** picks up from there.

Each Station runs Claude Code in a sandbox with one prompt and a typed result. Only the Foreman writes to Linear.

> [!IMPORTANT]
> Ticket text is treated as untrusted. The sandbox receives the repository and the Claude token only, prompts are passed inline, and logs carry fixed step names rather than anything from a Ticket. See the invariants in [CLAUDE.md](CLAUDE.md).

## What you need

- A **GitHub** account, with a GitHub App you create (the worker's key to start Runs)
- A **Cloudflare** account to host the worker (the free plan is enough)
- A **Linear** workspace, with an app you create (named `Hopper` by default)
- **Claude Code** on a Pro or Max plan, for the agent's token
- **Node** and the **GitHub CLI** on your computer, once, for setup

## Get started

Follow [docs/setup.md](docs/setup.md). It takes about half an hour and links straight to the pages that create the apps.

> [!TIP]
> Once set up, create a Ticket labelled `repo:owner/name`, delegate it to Hopper, and follow the Run from the Session or your repository's Actions tab.

## Documentation

| Document | What's in it |
| --- | --- |
| [GLOSSARY.md](GLOSSARY.md) | Domain vocabulary: Factory, Foreman, Order, Line, Station, Run, Session, Gate |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Execution flow, module boundaries, locks and `run-state.json` |
| [docs/setup.md](docs/setup.md) | GitHub App, worker, Linear app and target repository setup |
| [docs/verify-first.md](docs/verify-first.md) | What is proven on real services, what is untested, and known issues |

## Development

```bash
npm test             # all tests
npm run typecheck    # TypeScript
```

There is no build step: TypeScript runs directly through `tsx`. Merging to `main` is a release, since target repositories call the reusable workflow at `@main`. The worker changes only on `npx wrangler deploy`.
