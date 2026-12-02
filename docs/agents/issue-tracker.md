# Issue tracker: Linear

Issues and specs for this repo live in Linear, workspace **Baz Studio**, team **BAZ**, project **Factory**. Use the `linear-baz-studio` MCP tools (not `linear`, which is a different workspace). GitHub Issues are not used.

The BAZ team also holds tickets for other repos, so every issue for this repo belongs to the **Factory** project. Scope every query with `project: "Factory"`.

## Conventions

- **Create an issue**: `save_issue` with `team: "BAZ"`, `project: "Factory"`, `labels: ["amitbaz/factory"]` (the `repo:amitbaz/factory` label the factory needs), `title`, `description` (Markdown). Check `list_issues` first for a duplicate.
- **Read an issue**: `get_issue` with the identifier (`BAZ-123`), then `list_comments` for the discussion.
- **List issues**: `list_issues` with `project: "Factory"`, plus `state` / `label` filters.
- **Comment on an issue**: `save_comment` with the issue identifier.
- **Apply / remove labels**: `save_issue` with `addLabels` / `removeLabels` (never `labels`, which replaces the whole set). Labels belong to the BAZ team: `list_issue_labels` with `team: "BAZ"`.
- **Close**: `save_comment` with the reason, then `save_issue` with `state: "Done"` (or `"Canceled"` for won't-do).

A bare `#42` in old commits or docs refers to a GitHub issue from before the move; `BAZ-123` is a Linear issue.

## Pull requests

**PRs as a request surface: no.**

Work closes through PRs: put `Fixes BAZ-123` in the PR body. If the issue hasn't moved to Done after the merge, move it by hand.

## The factory reads this tracker too

The factory runs on Linear tickets, this repository's included: `.github/workflows/factory-ticket.yml` is its caller, since `factory.yml` is the reusable workflow. Never delegate a Factory-project issue to the factory app unless the user asks: delegation is what starts a run.

## When a skill says "publish to the issue tracker"

Create a Linear issue in team BAZ, project Factory.

## When a skill says "fetch the relevant ticket"

`get_issue` with the identifier, then `list_comments`.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: one issue labelled `wayfinder:map` (create the label in BAZ with `create_issue_label` if missing), holding the Notes / Decisions-so-far / Fog body.
- **Child ticket**: an issue with `parentId` set to the map. Label `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, assigned to the driving dev.
- **Blocking**: Linear's native relations, `save_issue` with `blockedBy: ["BAZ-…"]`. A ticket is unblocked when every blocker is Done or Canceled.
- **Frontier query**: `list_issues` with `parentId: <map>` and open states; drop any with an open blocker or an assignee; first in map order wins.
- **Claim**: `save_issue` with `assignee: "me"`, the session's first write.
- **Resolve**: `save_comment` with the answer, `save_issue` with `state: "Done"`, then append a context pointer (gist + link) to the map's Decisions-so-far.
