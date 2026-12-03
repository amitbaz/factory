# Design approval in triage (`propose`) and removing `ready-for-agent`

Status: approved by Amit Baz on 2026-12-02. Items marked **[call]** are proposals; everything else was decided by Amit Baz in conversation or is a documented fact. Builds on [the triage design](2026-12-02-triage-design.md) and [the spec design](2026-12-02-spec-implement-design.md).

## Intent

Today, delegating an untriaged ticket gives triage a binary choice between asking for missing requirements (`needs-info`), refusing the ticket (`human` / `wontfix`), or immediately running Opus (`ready`) on whatever design triage chose. There is no way to review and approve a proposed approach before code is written.

At the same time:
- `ready-for-agent` is a leftover manual gate from before triage existed: it adds a required Linear setup step and a `LABEL_MISSING` failure mode without carrying information the app's own triage comments cannot carry.
- Tickets delegated from Linear's `Triage` inbox return to `Triage` even after triage has finished (`human`, `wontfix`), and keep the app as `delegate` even when the app handed the ticket off.

This piece:
1. Adds a **`propose`** triage outcome so non-trivial tickets pause with a proposed design for human approval before implementation, while small obvious changes still fast-track in one run.
2. Adds both a hard switch (optional **`design`** label) and a plain-text trigger so a person can always force a design review upfront.
3. **Removes `ready-for-agent` completely**, replacing its "already triaged" state with the app's own triage comment headings.
4. Graduates triaged tickets out of Linear's `Triage` inbox and clears `delegate` when triage hands off (`human`) or declines (`wontfix`).

## Goals

- Non-trivial tickets pause after triage with a proposed design (`propose`) so Amit can approve or steer the approach before Opus writes code.
- Small, local, obvious tickets still go from triage to PR in one run (`ready`).
- Amit can force a design pause upfront via the optional `design` label (enforced in code) or by asking in ticket/comment/session text.
- Workspaces no longer need a `ready-for-agent` label in Linear; `repo:owner/name` is the only required label.
- Tickets triaged from `Triage` leave the `Triage` inbox once triage reaches a conclusion (`propose`, `human`, `wontfix`), while `needs-info` stays in `Triage`.
- `human` and `wontfix` clear `delegate` so the factory is no longer assigned to tickets it is not working on.

## Non-goals

- Fixing the four pre-existing triage/spec bugs tracked separately in Linear (`BAZ-138`, `BAZ-139`, `BAZ-140`, `BAZ-141`).
- Automatically canceling `wontfix` tickets. `wontfix` still leaves the ticket open so closing remains a human decision.
- A manual "skip triage on a brand-new ticket" label. Every new ticket goes through triage; retries after `ready` skip triage automatically.
- Changes to the Cloudflare worker's dispatch payload, caller workflow, secrets, sandbox setup, or public-log rules.

## Anti-goals

- Triage bypassing an explicit `design` label because the model judged the ticket "small".
- A leftover `design` label trapping an approved ticket in an infinite `propose` loop.
- A user-authored comment spoofing an approved `## Agent Brief` to skip triage.
- Spec waves stalling on `propose` for sub-tickets whose parent Spec is already the approved design.

## Approaches considered

1. **Hybrid `propose` outcome + optional `design` label + plain-text trigger. Picked by Amit.** Triage judges whether a ticket has one obvious path (`ready`) or design trade-offs (`propose`), while `design` (enforced in code) and plain text let the person force a pause whenever they already know they want to review the design first.
2. **Always pause after triage.** Dropped: adds an unnecessary round-trip on tiny, obvious fixes.
3. **Explicit-only pause.** Dropped: forces the person to guess ticket complexity before anyone has read the codebase.

For `ready-for-agent`:
1. **Remove `ready-for-agent` completely; track readiness from the app's latest triage comment. Picked by Amit.** Eliminates a required Linear setup step, removes `addLabel` and `LABEL_MISSING` failure modes, and makes the Linear comment stream self-describing (`## Design Proposal` vs. `## Agent Brief` vs. `## Human Brief`).
2. **Keep `ready-for-agent` as an optional skip-triage label.** Dropped: adds label clutter and two ways to represent readiness.

## What changes for the person

| Situation | Ticket state | `delegate` | Comments & labels | Session activity |
|---|---|---|---|---|
| Delegated, not yet `ready` (or has `design` label) | → `In Progress` | Kept | — | `thought`: `"Started. Triaging first."` |
| Delegated, latest app triage comment is `## Agent Brief` and no `design` label | → `In Progress` | Kept | — | `thought`: `"Started."` (skips triage, goes straight to `implement`) |
| Triage: `ready` (and no `design` label) | Stays `In Progress` → `In Review` after PR | Kept | Posts `## Agent Brief`; then runs `implement` in the same run | `thought`: `"Triaged; implementing."`, then normal `implement` closing |
| Triage: `propose` (or `ready` coerced by `design` label) | If started in `Triage` → first `backlog` state (fallback: first `unstarted`); else starting state | **Kept** | Posts `## Design Proposal`; removes `design` label if present | `elicitation` with `proposal` + *"The full proposal is on the ticket. Reply to approve or ask for changes."* |
| Triage: `needs-info` | Starting state (including `Triage`) | **Kept** | Posts `## Triage Notes` | `elicitation` with `questions` + *"My triage notes are on the ticket. Reply to triage again."* |
| Triage: `human` | If started in `Triage` → first `backlog` state (fallback: first `unstarted`); else starting state | **Cleared** *(before closing msg)* | Posts `## Human Brief` with reason | `response` with `reason` + *"The brief is on the ticket. To have me implement it anyway, delegate it again and say so."* |
| Triage: `wontfix` | If started in `Triage` → first `backlog` state (fallback: first `unstarted`); else starting state (**left open**) | **Cleared** *(before closing msg)* | Posts `Already implemented.`, `Rejected.` or `Could not reproduce.` with explanation | `response` with `explanation` + *"I left the ticket open. Delegate it again if you want me to reconsider."* |
| Stop, undelegate, or move during triage | Starting state (including `Triage`) | **Cleared** | — | `response`: `"Stopped. To start again, delegate this ticket to me again."` |
| Triage crashes, times out, or returns malformed output | Starting state (including `Triage`) | **Kept** | — | `error` with run link + `"Reply to try again."` |
| Triage `ready`, then `implement` fails or is `blocked` | Starting state (or `Triage` if it started there) | **Kept** | `## Agent Brief` stays on the ticket, so replying skips triage and goes straight to `implement` | Normal `implement` closing (`error` / `elicitation`) |

## Triage pass and `propose`

### Schema

`triageSchema` in `src/triage.ts` gains a fifth branch:

```ts
z.object({ status: z.literal("propose"), brief: text, proposal: text })
```

`Outcome` in `src/outcome.ts` gains `{ kind: "propose"; proposal: string }`, and `runTicket()`'s return union gains `"propose"`.

- `brief`: full `## Design Proposal` Markdown posted on the ticket, using the Agent Brief template plus a **`**Design decisions:**`** section recording the chosen approach and key trade-offs.
- `proposal`: concise summary of the proposed approach and trade-offs posted directly to Linear's Agent Session (`elicitation`) so Amit can review and reply from the session thread without opening the comment unless he wants full interface details.

### Decision rules in `prompts/triage.md`

- **First pass (no earlier app brief or proposal):**
  - Return **`propose`** whenever the ticket, comments, or session messages ask to see a design/approach/plan before coding (plain-text trigger).
  - Return **`propose`** whenever writing the brief requires choosing among multiple viable approaches, changing or adding interfaces/types/config/state machines, or touching multiple subsystems.
  - Return **`ready`** only when the change is small, local, and has one obvious implementation path following existing codebase patterns.
- **Follow-up pass (earlier app `## Design Proposal` or `## Agent Brief` exists):**
  - **[call]** `prompts/triage.md` receives `{{BRIEF}}` (already supported by `src/prompt.ts`) containing the latest app proposal or brief, so triage sees the exact prior contract without having to hunt through raw comments.
  - Pure approval (`"looks good"`, `"go"`): triage returns **`ready`** with the approved brief, which posts `## Agent Brief` and immediately runs `implement` in the same run.
  - Approval with tweaks (`"use Map instead of Record and build it"`): triage incorporates the tweaks into `brief`, returns **`ready`**, posts `## Agent Brief`, and runs `implement` in the same run.
  - Design iteration (`"what if we did X instead? show me the updated design"`): triage revises the brief and returns **`propose`** again.

## Removing `ready-for-agent`

`READY_LABEL`, `hasReadyLabel`, `LABEL_MISSING`, `LABEL_NOT_ON_TICKET`, and `addLabel` are removed.

### Distinct app triage comment headings

Every triage comment posted by the app starts with `TRIAGE_DISCLAIMER` (`> *This was generated by AI during triage.*`) followed by a heading that identifies the outcome:

- `ready` → `## Agent Brief`
- `propose` → `## Design Proposal`
- `human` → `## Human Brief` (with `**Why this needs a person:** <reason>`)
- `needs-info` → `## Triage Notes`
- `wontfix` → `Already implemented.` / `Rejected.` / `Could not reproduce.`

**[call] Readiness rule (`isTriagedReady(comments, appUserId)`):**
Scan `comments` (oldest first) for the **newest** comment authored by `appUserId` that starts with `${TRIAGE_DISCLAIMER}\n\n`.
- If that newest app triage comment starts with `${TRIAGE_DISCLAIMER}\n\n## Agent Brief`, the ticket is **ready for `implement`** (skip triage, unless the `design` label is present).
- Otherwise (no triage comment yet, or the newest triage comment is `## Design Proposal`, `## Human Brief`, `## Triage Notes`, or `wontfix`), triage runs.

Why newest-wins works for every transition:
- Brand-new ticket → no triage comment → triages.
- `ready` → posts `## Agent Brief` → if `implement` fails, asks a `blocked` question, or gets a PR tweak reply, newest triage comment is still `## Agent Brief` → skips triage, goes straight to `implement`.
- `propose` → posts `## Design Proposal` → newest is not `## Agent Brief` → reply runs triage → approval posts `## Agent Brief` and implements in the same run.
- Re-thinking a previously `ready` ticket by adding `design` → `design` forces triage → `propose` posts `## Design Proposal` as the newest triage comment → stays unready until approved.
- Overriding `human` or `wontfix` → re-delegate and say *"implement anyway"* → newest is `## Human Brief` / `wontfix` → triage runs, sees the instruction, returns `ready` → posts `## Agent Brief` and implements.

**`latestBrief()` and `latestProposalOrBrief()`:**
- `prompts/implement.md` continues to receive the latest `## Agent Brief` via `latestBrief()`. On `ready`, `triage()` still re-reads `linear.getTicket(ticket.id)` after posting the comment so `implement()` receives the newly posted `## Agent Brief` in `ticket.comments`.
- `prompts/triage.md` receives the latest `## Agent Brief` or `## Design Proposal` via `{{BRIEF}}`.

## `design` label and spec waves

### Optional `design` label

- Constant `DESIGN_LABEL = "design"` and helper `hasDesignLabel(labels)` in `src/conditions.ts`.
- Completely optional: workspaces that never use it do not need to create it in Linear.
- **Precedence:** If `design` is on the ticket, triage **always** runs (even if `isTriagedReady()` is true).
- **Code-enforced gate:** If `design` is on the ticket and the triage agent returns `ready`, `src/triage.ts` converts it to `propose` before posting/returning. **[call]** When coerced from `ready`, `proposal` defaults to the brief's `**Summary:**` line (or a short fallback *"Review the proposed design on the ticket."*).
- **One-shot removal:** When a run ends as `propose` and the ticket has the `design` label, `triage()` removes it via `removeLabel` (`issueRemoveLabel`) using the label's `id` fetched in `getTicket()`. Removal is best-effort (a failure is logged, not fatal), so the proposal is still delivered. Removing `design` ensures the user's approval reply does not loop back into `propose`; re-adding `design` later always forces another pause.

### Inside a delegated Spec (`src/spec-build.ts` and `src/spec-start.ts`)

- The parent Spec is already the approved design. `prompts/triage.md` instructs triage: when a spec is given, do not return `propose` unless the sub-ticket itself explicitly asks for design review in text (or carries the `design` label, which code enforces).
- In `src/spec-build.ts`:
  - Readiness check becomes `isTriagedReady(ticket.comments, me) && !hasDesignLabel(ticket.labels)`.
  - If a sub-ticket returns `propose`, it is treated like other non-`done` outcomes (`set-aside`, `priorStateId` restored as today, proposal posted on the ticket via `asked(outcome)`). `Triage` → `Backlog` graduation and `delegate` clearing apply to standalone `runTicket()` runs (in a spec, the parent Spec holds the delegation).
- In `src/spec-start.ts`:
  - `triaged` passed to `buildPlanPrompt` uses `isTriagedReady(ticket.comments, me) && !hasDesignLabel(ticket.labels)` instead of `hasReadyLabel`.

## Linear states and API

### Graduating out of `Triage`

`pickStates(states)` in `src/linear.ts` gains a `triaged` (or `backlog`) target alongside `inProgress` and `inReview`:
- First state with `type === "backlog"` (lowest `position`), falling back to the first state with `type === "unstarted"` (lowest `position`).

In `runTicket()` (`src/run.ts`), when leaving `In Progress` at the end of a run:
- `done` → `inReview` (unchanged).
- `propose`, `human`, `wontfix` → if the ticket started in a state with `type === "triage"`, move to `pickStates(ticket.teamStates).triaged` (fallback: `state.todoStateId` if none exists); otherwise move back to `state.todoStateId`.
- `needs-info`, `blocked`, `stopped`, `failed` → `state.todoStateId` (unchanged; keeps `needs-info` in `Triage`).

`leftStartedAfter()` already treats `START_STATES = ["triage", "backlog", "unstarted"]`, so moving `In Progress` → `Backlog` / `Todo` preserves the queued-run guard unchanged.

### Clearing `delegate`

In `runTicket()` (`src/run.ts`), `removeDelegate()` runs before posting the closing activity for `stopped`, `human`, and `wontfix` (kept for `done`, `blocked`, `needs-info`, `propose`, `failed`).

### Linear GraphQL changes (`src/linear.ts`)

- `getTicket()` selects `id` on each label (`labels(first: 50) { nodes { id name parent { name } } }`), adding optional `id?: string` on `Label` (or `id: string` on `Ticket["labels"]`).
- Replace `addLabel` with `removeLabel(gql, issueId, labelId)` calling Linear's `issueRemoveLabel(id, labelId) { success }` mutation.
- No new OAuth scopes: `LINEAR_SCOPES` is unchanged (`issueRemoveLabel` uses the existing `write` scope).
- `checkConditions()` no longer returns `ready` (since readiness depends on comments + `appUserId`, which the worker does not need; `run.ts` and `spec-build.ts` compute readiness from `ticket.comments`, `ticket.labels`, and `me`).

## Unchanged

- Worker (`src/worker.ts`) dispatch conditions and payload (it already didn't require `ready-for-agent`).
- Caller workflow (`.github/workflows/factory-ticket.yml`) and reusable workflow (`.github/workflows/factory.yml`).
- Secrets, sandbox (`bwrap`), stop watch, cleanup job, branch choice, PR creation, App token, and public-log rules. New final log line: `Result: propose`.

## Testing

Unit tests with injected deps:
- `test/conditions.test.ts`: `hasDesignLabel`; `READY_LABEL` / `ready` removed from `checkConditions`.
- `test/triage.test.ts`:
  - `triageSchema` accepts `propose` and rejects empty `brief`/`proposal`.
  - `triageComment` formats `## Agent Brief`, `## Design Proposal`, `## Human Brief`, `## Triage Notes`, and `wontfix`.
  - `isTriagedReady` and `latestBrief` / `latestProposalOrBrief`: newest-wins across `ready` → `propose` → `ready`, ignores non-app authors, ignores `human` / `needs-info` / `wontfix`.
  - `triage()`: `design` label coerces `ready` → `propose` and calls `removeLabel`; `design` removal failure is non-fatal.
- `test/run.test.ts`:
  - Ticket with `## Agent Brief` and no `design` skips triage; adding `design` forces triage.
  - `propose`: posts `## Design Proposal`, removes `design`, graduates `Triage` → `Backlog` (fallback `Todo`), keeps `delegate`, posts `elicitation`, does not run `implement`.
  - `needs-info`: stays in `Triage`, keeps `delegate`.
  - `human` & `wontfix`: graduate `Triage` → `Backlog`, clear `delegate` before closing message, leave ticket open.
  - `stopped` / `failed`: restore `Triage` unchanged.
- `test/spec-build.test.ts` & `test/spec-start.test.ts`: readiness from `isTriagedReady` + `!hasDesignLabel`; sub-ticket `propose` sets ticket aside.
- `test/linear.test.ts`: `pickStates` selects `triaged` (`backlog` then `unstarted`); `removeLabel` calls `issueRemoveLabel`.

Proven on real tickets in `sandcastle-dummy`, recorded in `docs/verify-first.md`:
- A ticket with `design` label pauses with `## Design Proposal`, removes `design`, graduates out of `Triage` to `Backlog`, and builds after a `"looks good"` reply.
- A small ticket without `design` goes straight from triage to PR without any `ready-for-agent` label in the workspace.
- A `human` or `wontfix` ticket started in `Triage` graduates to `Backlog` and clears `delegate`.
- A `needs-info` ticket started in `Triage` stays in `Triage` and keeps `delegate`.

## Docs

- `docs/setup.md`: remove `ready-for-agent` from the label setup and "What happens" table; document optional `design` label, `propose` row, `Triage` graduation, and `delegate` clearing on `human` / `wontfix`.
- `docs/superpowers/specs/2026-12-02-triage-design.md`: add pointer to this document for `propose`, `ready-for-agent` removal, and state/delegate updates.

## Left to the builder

Exact prompt wording in `prompts/triage.md` (including `**Design decisions:**` in the template and the spec-ticket rule), session message copy, helper naming (`isTriagedReady`, `latestProposalOrBrief`), and test structure.
