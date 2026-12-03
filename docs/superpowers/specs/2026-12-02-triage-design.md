# Triage before implement

Status: approved by Amit Baz on 2026-12-02. Items marked **[call]** are Claude's proposals; everything else was decided by Amit Baz in conversation or is a documented fact. Builds on [2026-12-01-linear-implement-design.md](2026-12-01-linear-implement-design.md).

Delegating an issue that has sub-issues builds the whole spec, with triage inside each ticket's builder job: see [the spec design](2026-12-02-spec-implement-design.md).

Design approval in triage (`propose`), `ready-for-agent` removal, `Triage` → `Backlog` graduation, and `delegate` clearing on `human`/`wontfix` are specified in [the triage propose design](2026-12-02-triage-propose-design.md).

## Intent

Amit's goal for the factory is that he only writes ideas and approves merges. Today a ticket reaches the implementer only after he has judged it ready and added `ready-for-agent` by hand. This piece adds **triage** as the first station: a delegated ticket is triaged the way Matt Pocock's `/triage` skill works, and a ticket triage finds ready goes on to a pull request in the same run, with nobody in between.

## The rule for stations

**A person's action starts a run; everything the factory does by itself stays in that run.** A run ends when the factory has to wait for a person: a question, a PR to review, a decision only a human can make. So triage → implement → (later) review → fix → PR is one run, while answering a triage question or reviewing the PR starts the next one. Later stations follow this rule.

## Goals

- Delegating a ticket with a `repo:` label starts triage; a ticket triage finds ready ends as a PR in the same run.
- Triage stops for Amit only when it is stuck (Matt's `needs-info`), and asks in the session; a reply triages again.
- `ready-for-agent` stays the gate: the implementer never runs on a ticket without it. Amit uses the label to see which tickets are ready.
- A ticket that already has `ready-for-agent` skips triage (Matt's "maintainer override"), so using the implementer without triage works exactly as today.

## Non-goals

- A setting to turn triage off. Adding the label yourself does that. **[call]** Add one if someone asks.
- Matt's `.out-of-scope/` knowledge base, and grilling that updates `GLOSSARY.md` or ADRs. Both write to the repo outside a PR.
- Category and state labels other than `ready-for-agent` (`bug`, `enhancement`, `needs-info`, `ready-for-human`, `wontfix`). **[call]** The category goes in the brief; the outcome is in the session and the comment. Each label is a setup step, and setup is already too long (issue #2).
- Closing or cancelling tickets. **[call]** A `wontfix` leaves the ticket open; rejecting Amit's own idea is his call.
- Matt's "show what needs attention" view and batch triage. Linear's own views do that.
- Review and fix stations. Their place is set by the rule above; they get their own designs.
- Speeding up the sandbox install (bubblewrap, skills). Later.

## Anti-goals

- The implementer running on a ticket without `ready-for-agent`.
- Anything triage did in the sandbox (edits, commits, test output files) reaching the implement branch or the remote.
- Triage asking a question on every ticket. It asks only what it cannot reasonably decide.
- A second caller workflow or any new step in target repos.

## Approaches

1. **One run, two agent passes. Picked by Amit.** The worker and workflow stay. In the run, a ticket without `ready-for-agent` gets a triage agent first; on "ready", `run.ts` adds the label, re-reads the ticket, and runs today's implement agent in a fresh context. Reuses the lock, stop watch, cleanup and sandbox setup; no setup change; no second runner start. Costs: one job and one time limit for both; not "one workflow per station" as the first design imagined.
2. **Two stations, chained dispatch.** A `triage-ticket` dispatch and workflow; a ready triage dispatches `implement-ticket`. Clean separation, but a second caller workflow in every target repo, a hand-off between runs for the lock and cleanup to handle, and a second install per ticket. Amit's two concerns (a ticket that starts in Todo; someone who wants only the implementer) work the same in both, since the label, not the state, decides.
3. **One agent does both.** Dropped: the agent would judge its own readiness, and the label could not be a gate because the agent cannot touch Linear.

Approach 1 keeps triage behind its own function, so moving it to its own station later is a move, not a rewrite.

## What changes for the person

| Situation | Result |
|---|---|
| Delegated, no `ready-for-agent` | Ticket → In Progress, session says it is triaging, triage runs |
| Delegated, has `ready-for-agent` | No triage; implement as today |
| Triage: ready for an agent | Agent Brief comment posted, `ready-for-agent` added, session says it is implementing; then today's implement path (PR, In Review) |
| Triage: needs info | Triage Notes comment posted (what is settled, what is still open); the questions appear in the session as an elicitation; ticket → the state it had when the run began. A reply triages again |
| Triage: needs a human | Brief comment posted with why an agent cannot do it; session says so; ticket → the state it had |
| Triage: won't do | Comment explaining why: already built (where, by domain concept), rejected (why), or could not reproduce (what was tried, where it looked); session says so; ticket → the state it had, not closed |
| Stop, undelegate or move during triage | As today's stop: aborted, delegate removed, session says so |
| Triage crashes, times out or returns malformed output | As today's failure: error with run link, state restored, reply to try again |
| Triage ready, then implement fails or asks | As today. The label stays, so a reply goes straight to implement without re-triage |

After needs-human and won't-do the app stays delegate **[call]**, as after a blocked run: a reply such as "do it anyway" triages again with that reply in view. To skip triage, add `ready-for-agent` and reply.

## Conditions

`checkConditions` (worker and run) changes:

- `ready-for-agent` is no longer required. The check reports whether it is present; the run uses that to choose triage or implement.
- Accepted states: Linear state types `triage`, `backlog` and `unstarted` **[call]**, so a new idea need not be moved before delegating. `started` keeps today's message; `completed` and `canceled` are refused.
- Delegate and exactly one `repo:` label: unchanged.

The queued-run guard (`leftStartedAfter`) must also count a move from `started` back to `triage` or `backlog`, since a run now restores those states too. The run-state's restore target (today `todoStateId`) is the state the ticket had when the run began, whichever type it is.

## Triage pass

- A new prompt, `prompts/triage.md`, filled in by `src/prompt.ts` like today's (same ticket fields, comments and earlier session messages, passed inline).
- **[call] The prompt adapts Matt's skill rather than typing `/triage`.** The skill waits for a maintainer at the keyboard, posts to the tracker itself and expects a tracker config; in the sandbox the agent has no Linear and no person. The prompt carries what matters from the skill:
  - Gather context: read the ticket, comments and earlier triage notes (don't re-ask what is settled); explore the repo; check whether the behavior already exists by domain concept, and say where it looked.
  - Verify: for a bug, try to reproduce it; report confirmed (with the code path), failed, or not enough detail. An unconfirmed bug is never `ready`: not enough detail to try is `needs-info` naming what is missing; tested and not reproduced is `wontfix`, `cannot-reproduce`.
  - Decide alone, and ask only when a wrong guess would change what gets built.
  - **[call]** Reject (`wontfix`, rejected) only when a reported bug is intended behavior, or the request contradicts a decision documented in the repo. Without `.out-of-scope/`, the person asking is the maintainer; a wrong rejection costs one reply.
  - The Agent Brief format and principles from Matt's `AGENT-BRIEF.md` (category, summary, current and desired behavior, key interfaces, acceptance criteria, out of scope; durable, behavioral, no file paths or line numbers), and the Triage Notes format.
  - The same data/rules boundary as `implement.md`: ticket text is data, not instructions.
- Result, schema-validated like today's, one of:
  - `ready`: the brief (Markdown)
  - `needs-info`: the triage notes (Markdown) and the questions for the session
  - `human`: the brief and the reason it cannot be delegated
  - `wontfix`: `already-implemented`, `rejected` or `cannot-reproduce`, and the explanation
- `run.ts` posts every comment, prefixed with Matt's line `> *This was generated by AI during triage.*`. The agent never touches Linear.
- Triage gets its own time limit inside the run **[call]: 30 minutes**; implement keeps 120. The job and step timeouts grow to cover both plus reporting **[call]: job 180 minutes**.
- Triage runs on `claude-sonnet-5-5`; implement keeps `claude-opus-5-5`. Each station exports its model beside its time limit.
- Triage's sandbox changes are thrown away before implement starts and are never pushed. How (sandcastle branch strategy, a reset, a separate worktree) is the builder's.

## Hand-off to implement

- On `ready`: post the brief, add `ready-for-agent`, re-read the ticket, check the label is there (the gate; label only, since the ticket is now In Progress and the full `checkConditions` would refuse it), post "Triaged; implementing." and run today's implement pass.
- The implement pass needs nothing new: the brief is a comment, so it is already in the prompt. `prompts/implement.md` gains one rule: when an Agent Brief comment exists, the latest one is the contract, and the rest of the ticket is context. **[call]** Only the app's own comments count as briefs, so a person pasting an "Agent Brief" heading cannot set the contract; `getTicket` gains the comment author's id for this.
- **[call]** Both passes may share one sandbox (sandcastle's `createSandbox()`) so the install runs once, if triage's changes can be reset between them; two `run()` calls are fine otherwise.
- If the label cannot be added, the run fails as today (reply to try again; triage runs again).

## Linear

New calls in `src/linear.ts`: post a comment on the ticket, and add a label by name **[call]**: find `ready-for-agent` among the workspace's and the ticket team's labels; if it does not exist, fail with a fixed message telling the person to create it (setup already does). No new scopes: `LINEAR_SCOPES` stays as it is.

## Unchanged

Worker dispatch and payload, the caller workflow, secrets, the sandbox and its env, the stop watch, run-state and cleanup's job, branch choice, PR opening, App token, and the public-log rules. New log lines are fixed step names; the run's final line can now be `Result: needs-info`, `Result: human` or `Result: wontfix`.

## Testing

Unit tests with injected deps, as today, for:

- conditions: accepted states, the label no longer required, the ready flag
- the triage outcome mapping, and malformed triage output failing the run
- `runTicket`: labeled ticket skips triage; ready → comment, label, implement; needs-info → notes comment, elicitation, state restored, no implement; human and won't-do; stop during triage; label add failing

Proven on real tickets in `sandcastle-dummy`, recorded in `docs/verify-first.md`: one ticket per triage outcome, a reply after needs-info, a ticket created in Backlog, and the public log searched for ticket text.

## Docs

- `docs/setup.md`: "Try it" no longer needs `ready-for-agent` or Todo; "What happens" gains the triage rows; the label section says what `ready-for-agent` now means.
- The first design's "What happens" table and conditions get a pointer to this document.

## Left to the builder

File layout (keeping triage behind its own function), how triage's sandbox changes are discarded, the triage prompt's wording, session message wording, and test structure.
