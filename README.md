# Factory

Delegate a Linear ticket to `factory` and get a GitHub pull request. A Claude Code agent does the work in a sandbox on a GitHub Actions runner, then reports on the ticket. Each person runs their own copy with their own accounts.

```
Linear: delegate a ticket to factory
  -> worker (Cloudflare): checks the ticket, asks your repository to start
  -> your repository: caller workflow -> this repository's implement.yml
       Claude Code in a sandbox: implements the ticket, commits
       bot pushes a branch, opens a pull request, ticket -> In Review
       progress, questions and the result appear in the Linear session
```

This first piece, `implement`, turns a ticket that is Todo, labelled `ready-for-agent` and `repo:owner/name`, and delegated to `factory` into a pull request. Triage, spec and review are planned.

## What it needs

- A GitHub account, with a GitHub App you create (the worker's key to start runs)
- A Cloudflare account to host the worker (the free plan is enough)
- A Linear workspace, with an app you create
- Claude Code on a Pro or Max plan, for the agent's token
- Node and the GitHub CLI on your computer, once, for setup

## Get started

Follow [docs/setup.md](docs/setup.md). It takes about half an hour and links straight to the pages that create the apps.

The design and the reasons behind it are in [docs/superpowers/specs/2026-12-01-linear-implement-design.md](docs/superpowers/specs/2026-12-01-linear-implement-design.md). What was proven before building is in [docs/verify-first.md](docs/verify-first.md).
