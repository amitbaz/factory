# Factory

Delegate a Linear Ticket or Spec to **Hopper** (your Factory's Foreman) and get a GitHub pull request. Claude Code Stations do the work in a sandbox on a GitHub Actions runner, while Hopper coordinates the Line and reports in Linear. Each person runs their own copy with their own accounts.

```
Linear: delegate a Ticket or Spec to Hopper
  -> worker (Cloudflare): checks the Order, dispatches factory-run to your repository
  -> your repository: .github/workflows/factory.yml (from templates/factory.yml) -> run.yml
       Foreman routes the Order onto a Production Line:
         ship-ticket: [triage] -> [implement] -> pull request -> In Review
         ship-spec:   waves of [plan] -> parallel [triage] + [implement] -> [merge] -> 1 PR
       each Station runs Claude Code in a sandbox with one prompt and a typed result
       Hopper owns every Linear write; progress, questions and the result appear in the Session
```

The Factory takes an Order labelled `repo:owner/name`, in Todo, Backlog or Triage, and delegated to `Hopper`. For a single Ticket, `ship-ticket` runs `triage` first (pausing with a design proposal when non-trivial or labelled `design`, unless it already has an approved Agent Brief), then `implement` into a pull request. For a Spec (a parent issue with open sub-issues), `ship-spec` runs parallel Waves with `plan`, `triage`, `implement`, and `merge` Stations into a single pull request.

See [GLOSSARY.md](GLOSSARY.md) for the domain vocabulary and [ARCHITECTURE.md](ARCHITECTURE.md) for the execution flow.

## What it needs

- A GitHub account, with a GitHub App you create (the worker's key to start runs)
- A Cloudflare account to host the worker (the free plan is enough)
- A Linear workspace, with an app you create (named `Hopper` by default)
- Claude Code on a Pro or Max plan, for the agent's token
- Node and the GitHub CLI on your computer, once, for setup

## Get started

Follow [docs/setup.md](docs/setup.md). It takes about half an hour and links straight to the pages that create the apps.
