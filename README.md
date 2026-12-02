# Factory

Delegate a Linear ticket to `factory` and get a GitHub pull request. A Claude Code agent does the work in a sandbox on a GitHub Actions runner, then reports on the ticket. Each person runs their own copy with their own accounts.

```
Linear: delegate a ticket to factory
  -> worker (Cloudflare): checks the ticket, asks your repository to start
  -> your repository: caller workflow -> this repository's factory.yml
       triage (unless already triaged ready, or labelled design): Claude Code in a sandbox
         reads the ticket and the code, then proposes a design, writes a brief, or asks you
       implement: Claude Code in a sandbox builds it from the brief, commits
       bot pushes a branch, opens a pull request, ticket -> In Review
       progress, questions and the result appear in the Linear session
```

The factory takes a ticket labelled `repo:owner/name`, in Todo, Backlog or Triage, and delegated to `factory`. It triages the ticket first (pausing with a design proposal when non-trivial or labelled `design`, unless it already has an approved Agent Brief), then implements it into a pull request. Spec and review are planned.

## What it needs

- A GitHub account, with a GitHub App you create (the worker's key to start runs)
- A Cloudflare account to host the worker (the free plan is enough)
- A Linear workspace, with an app you create
- Claude Code on a Pro or Max plan, for the agent's token
- Node and the GitHub CLI on your computer, once, for setup

## Get started

Follow [docs/setup.md](docs/setup.md). It takes about half an hour and links straight to the pages that create the apps.
