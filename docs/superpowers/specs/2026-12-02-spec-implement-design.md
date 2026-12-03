# Implement a whole spec

Status: approved by Amit Baz on 2026-12-02. Items marked **[call]** are Claude's proposals; everything else was decided by Amit Baz in conversation or is a documented fact. Builds on [the implement design](2026-12-01-linear-implement-design.md) and [the triage design](2026-12-02-triage-design.md).

## Intent

Amit's goal for the factory is that he only writes ideas and approves merges. Larger ideas become a spec: a parent issue in Linear whose tickets are its sub-issues, ordered by "blocked by" links. Today he builds such a spec by hand in a local session: one integration branch, a builder per ticket, parallel where the links allow, a merger, and one PR that closes the spec and every ticket.

**The factory does not depend on how a spec was written.** Amit may write specs with Matt Pocock's skills today and with another workflow tomorrow; the factory must behave the same. Its contract is Linear's own structure: a parent issue, its sub-issues, their "blocks" links, states and labels. It never relies on a skill's template, section names or commands. Ticket and spec text reach the agents verbatim, as data.

This piece lets the factory do that: **delegating a spec ends in one pull request for the whole spec**, built ticket by ticket, in parallel where the blocking links allow, with nobody in between unless a ticket needs an answer.

The next piece after this one replaces the dependency on `/implement` and splits building from reviewing in a build → review → fix → PR loop. Review is not part of this design.

## What we learned first

Research (2026-12-02) into how other coding agents ship work that spans several tickets:

- Agents built around one ticket (Copilot, Codex, Amp, Tembo, Linear's agent, Factory's ticket mode) open one PR per ticket and leave ordering to a person. GitHub's guide: "use sequential workflows when tasks have dependencies".
- Agents built to take a whole feature mostly end in one branch and one PR: Augment's Project Builder ("we prefer to one-shot if possible… 'Small PRs' was always a workaround for human review bandwidth"), Cursor's long-running agent, Kiro Web. Open-source spec loops (CCPM, bmad-loop, Ralph, Spec Kit, sandcastle's parallel template, `/implement-spec`) use an integration branch with each task merged in.
- Nobody documents starting this by delegating a Linear parent issue. That trigger is the new part.
- Risks of one large PR: review quality drops with diff size; an early mistake compounds through dependent tickets; rollback is all or nothing. Mitigations here: one merge commit per ticket so the PR reads ticket by ticket, and (next piece) an AI review of the whole diff before the PR.

## Goals

- Delegating an issue that has sub-issues builds every open sub-issue and opens one PR that closes the spec and all of them.
- Tickets whose blockers are merged are built at the same time, each on its own runner.
- A ticket that needs an answer holds back only itself and the tickets that depend on it; everything else is built before the factory asks.
- Delegating a single ticket works exactly as today, inside a spec or not.
- No change to setup: same caller workflow, same secrets, same labels.

## Non-goals

- Code review and fixing before the PR. Next piece.
- Stacked PRs, or one PR per ticket for a delegated spec.
- Continuous scheduling (starting a ticket the moment its last blocker merges, instead of in waves). Possible later without changing the roles.
- Sub-issues of sub-issues. **[call]** Only the spec's direct sub-issues are tickets.
- Triaging the spec itself. Its tickets are triaged as today when they lack `ready-for-agent`.
- Anything about how specs or tickets are written. Any workflow that produces the Linear structure above works.
- Other shapes of spec, for now: a Linear project with its issues (a project cannot be delegated), or a task list in a repo file (Spec Kit, Kiro). Decided by Amit: the parent issue is the only shape for now; a workflow that keeps tasks elsewhere puts them into Linear as sub-issues with "blocks" links.

## Anti-goals

- An agent touching Linear. The orchestrator makes every Linear write, as `run.ts` does today.
- Two jobs pushing the spec branch, or two runs building the same ticket.
- A stop that leaves any builder running.
- Agent or ticket text in the public Actions log, in step `env` (GitHub prints it), or in artifacts of a public repo.
- A spec run waiting on a person while there is still work it could do.

## Approaches

Where the builders run:

1. **Side by side on one runner.** One process runs up to N sandboxes and merges as each finishes. Simplest coordination, but N builders share 2 to 4 CPUs (installs and test suites at once), and the whole spec must fit one 6-hour job.
2. **Waves of jobs. Picked by Amit.** Each wave is one workflow run: a plan job picks the ready tickets, a matrix runs one builder job per ticket on its own runner, a merge job merges them in a fixed order and starts the next wave or ends the spec. Every builder gets a whole runner and its own 6 hours; merging happens in one place, so nothing races. Cost: a wave waits for its slowest ticket. On a real spec (AI-495: nine tickets, `496 → 497 → 498 → 499 → 500 → {501, 502} → 503 → 504`) only one wave has two tickets, so little is lost.
3. **Builder jobs that merge themselves and start what they unblock.** Fastest, but the orchestrator is spread over many jobs: simultaneous merges, the same ticket started twice, two jobs each deciding they finished the spec.

Also dropped: one PR per ticket or stacked PRs (Amit wants one approval per spec), one agent building the whole spec (loses the fresh context per ticket, and would not fit 6 hours), and one ticket per job in sequence (no parallelism; Amit wants it).

Whether the orchestrator includes an agent:

- **A. Code only:** blocking links decide; the merger fixes what collides.
- **B. Plus a planning agent for every wave of two or more tickets. Picked by Amit.** Parallel builders cannot see each other's work, so they name the same thing differently (reported by users of Matt Pocock's `/implement-spec`: one ticket added `blockedSince`, another `blockedOn`). The planner writes shared notes for the wave and can hold a ticket back when two would collide badly.

## Words

- **Spec**: a delegated issue that has at least one sub-issue. No `spec` label needed. **[call]** Any parent issue counts, so setup gains no label.
- **Ticket**: a direct sub-issue of the spec.
- **Spec branch**: the spec's Linear branch name, chosen with today's `chooseBranch` rules. The PR's head.
- **Ticket branch**: the ticket's Linear branch name, cut from the spec branch.
- **Merged**: a ticket whose merge commit is on the spec branch. **[call]** Recognized by a trailer in the merge commit (`Factory-Ticket: <issue id>`), not by Linear state, which a person can change.
- **Ready**: a ticket that is not merged, not Done or Canceled, and whose every blocker inside the spec is merged, Done or Canceled. A blocker outside the spec counts only when Done or Canceled. **[call]**
- **Busy elsewhere**: a ticket that is not merged and is In Progress or In Review without being in this spec run's current wave (a person moved it, or it was delegated alone earlier and has its own PR). **[call]** The spec run neither builds it nor sets it aside; its dependents wait until it is Done or Canceled. When only busy and set-aside tickets are left, the closing message names the busy ones.
- **Set aside**: a ticket that ended this spec run stuck (question, needs-info, needs a human, won't do), failed, or could not be merged; plus every ticket that depends on it, directly or not.

## The roles

**Orchestrator.** Code, not an agent. Reads the spec, its tickets, and each ticket's blockers (`inverseRelations` of type `blocks`) from Linear, and the merged set from the spec branch. Decides each wave, starts the next, ends the spec. Makes every Linear write.

**Planner.** An agent, only for waves of two or more tickets. Reads the spec, those tickets and the repo. Returns:
- shared notes for the wave: names the tickets must agree on, files or modules more than one ticket will touch, and who adds what;
- the tickets to hold back to a later wave, with a reason. **[call]** It may hold back, never add, and must leave at least one ticket in the wave.

**Builder.** Today's implement station (and triage first when the ticket lacks `ready-for-agent`), one per ticket, fresh context, its own sandbox and runner. Its prompt gains the spec (title and description) as context and the wave's notes. Works on the ticket branch. **[call]** When the ticket branch already exists (a retry after a question, a failure or a failed merge), the spec branch's tip is merged into it first and the builder agent resolves any conflict before its own work, so the ticket always merges back cleanly and partial work is kept.

**Untriaged tickets in a wave.** Triage runs inside the builder job, after the planner. **[call]** The planner is told which tickets are untriaged and must not make another ticket rely on something only an untriaged ticket adds. If such a ticket is then set aside, the merger agent's checks catch what broke.

**Merger.** Merges the wave's finished ticket branches into the spec branch, one merge commit per ticket (`--no-ff`, with the trailer), in the tickets' order under the spec (Linear's sub-issue order). **[call]**
- A one-ticket wave: plain git in code. The ticket branch holds the spec branch's tip (cut from it, or a retry merged it in) and nothing else moves the spec branch during a wave, so it cannot conflict.
- A wave of two or more: always the merger agent. It merges, resolves conflicts, runs the repo's checks after the merges, and fixes only what the merging broke. A ticket it cannot merge is set aside; the merges before it stand.

## What happens

| Situation | Result |
|---|---|
| Spec delegated | Spec → In Progress, 👀, run link, session says it is building the spec and lists the first wave |
| A wave starts | Each ticket in it → In Progress; the session lists the wave |
| A ticket is built | Ticket branch pushed; the builder's summary is posted as a comment on the ticket **[call]** (the merge job and the PR body read it from there) |
| A wave is merged | Spec branch pushed; ticket branches deleted **[call]**; the session says what merged and what is next; the next wave starts |
| Every ticket merged | One PR from the spec branch: title is the spec's title, body is a short spec summary, one section per ticket from its summary, and `Closes` with the spec and every ticket **[call]**. Spec and tickets → In Review; closing message with the PR link |
| A ticket gets stuck | It and its dependents are set aside; the rest go on. When nothing more is ready: one elicitation in the spec's session listing each set-aside ticket with its outcome (`question`, `human`, `wontfix`, `failed` or `not merged`; an already-implemented `wontfix` says no work is needed and the ticket only has to be closed or taken out of the spec; a `cannot-reproduce` one asks for steps that reproduce it); the spec and every unmerged ticket go back to the state they had before this spec run; merged tickets stay In Progress |
| Reply to that elicitation | A new spec run. Merged tickets are skipped; each stuck ticket's builder sees the reply (the spec's session messages are in its prompt) and continues from its own branch |
| A ticket fails, or the merger cannot merge it | Like stuck, with the reason. A reply retries it |
| Stop or dismiss the spec's session, undelegate the spec, or move it out of In Progress | Every running job aborts its agent, pushes partial commits to its own branch, opens no PR. The spec's state is left as the person set it (or restored if still In Progress), unmerged tickets restored, delegate removed before the closing message, as today |
| A person moves one ticket out of In Progress during a wave | That builder stops; the ticket is set aside as stopped; the rest go on **[call]** |
| A ticket in the spec delegated alone | As today (one PR against the default branch) when its blockers are Done or Canceled. Otherwise no run: the session names the blockers and suggests delegating the spec. **[call]** Also no run while its spec is In Progress and delegated to the app: the session says the spec run will build it |
| Tickets added to the spec during a run | Picked up by the next wave's plan **[call]** |
| Spec delegated with every ticket already merged and its PR open | No run; the session points to the PR **[call]** |
| A job crashes or times out | Its cleanup restores what it moved and reports in the spec's session, as today. A crashed builder's ticket is set aside as failed by the merge job (which runs whatever the builders did) |

## Waves and the workflow

- The worker is unchanged except for the new conditions below. It sends today's dispatch; the plan job finds out whether the issue is a spec.
- The reusable workflow gains the spec path: a **plan** job, a **build** matrix (one job per ticket, `fail-fast: false`), and a **merge** job that runs whether or not builders failed. A single ticket takes today's path unchanged.
- **[call] The default branch.** The first wave cuts the spec branch from the default branch. Each later wave's plan job first merges the default branch into the spec branch, so a blocker Done outside the spec (or a ticket shipped alone) is present before dependents are built, and the final PR stays mergeable. A clean merge is plain git; a conflict goes to the merger agent in the plan job; if it cannot resolve it, the spec run ends as failed with that reason.
- **[call]** At most 5 tickets per wave; the rest wait for a later wave. A private repo on the free plan has 20 concurrent jobs.
- The merge job starts the next wave with `repository_dispatch` using `GITHUB_TOKEN`, which GitHub allows to start a run. The caller already grants `contents: write`.
- The concurrency group stays per issue, so one wave of a spec runs at a time; builder jobs inside a wave are not limited by it.
- A wave dispatch carries the same ids as today plus a marker that it continues a spec run. **[call]** The continuation is accepted only when the spec is In Progress, delegated to the app, and its session not stopped; the trust is the same as today's dispatch (anyone with write access).
- What moves between jobs: ids only, through job outputs and dispatch payloads. Planner notes go to Linear as a comment on the spec **[call]** (the builders read it there, and Amit can see it); builder summaries as comments on their tickets. Nothing an agent wrote passes through job outputs, `env` or artifacts.
- Time limits **[call]**: planner 30 minutes, builder as today (triage 30, implement 120, job 180), merger agent 60 minutes.

## Conditions

`checkConditions` (worker and run) gains:
- A spec needs a `repo:` label on the spec; its tickets need none.
- A delegated ticket that has a parent and a blocker not Done or Canceled is refused with the blockers' identifiers and the suggestion to delegate the spec.
- A spec with no open sub-issues is treated as a single ticket. **[call]**

The spec's state is the spec run's lock, as a ticket's state is today. Each ticket's state is its builder's lock.

## Prompts

New, in `prompts/`, filled in by `src/prompt.ts` and passed inline like today's:
- `plan.md`: the planner, with the spec, the wave's tickets and their briefs, and the result format (notes, held-back tickets).
- `merge.md`: the merger agent, with the ticket identifiers and branches in order and the result format (merged, or which ticket could not be merged and why).

`implement.md` gains a SPEC section (title, description) and a WAVE NOTES section, both data, with one rule: the ticket (or its brief) is the work; the spec and notes are context, and the notes' names are binding.

`triage.md` gets the same SPEC and WAVE NOTES sections, so a sub-ticket is triaged with the spec and the notes the builder will see; the build job reads the notes once and gives both stations the same values.

## Linear

New reads: a ticket's parent, the spec's sub-issues with their state and sort order, and each ticket's blockers (`inverseRelations`, type `blocks`). No new writes beyond today's (state, comment, activity, delegate), and no new scopes.

## Verify first

1. A reusable workflow called from `repository_dispatch` can build a matrix from a job output and run a job after it whatever the matrix did.
2. `repository_dispatch` sent with `GITHUB_TOKEN` from inside the reusable workflow starts the caller's workflow again.
3. A run queued in the per-issue concurrency group behind a running wave waits and starts.
4. `inverseRelations` returns blockers set in Linear's UI and through its API, including blockers in another team.
5. Two builder jobs in one wave, each on its own runner, can each install the sandbox and run in parallel inside the plan's limits.

## Testing

Unit tests with injected deps, as today: the ready set and set-aside closure (chains, a fan-out, a blocker outside the spec, a cycle); the merged set from trailers; wave outcomes (all merged, one stuck, merge failed, stop); conditions (spec, lone ticket with open blockers); the PR body and `Closes` list.

Proven on `sandcastle-dummy` with a small spec, recorded in `docs/verify-first.md`: four tickets with one two-ticket wave; a conflict the merger resolves; a stuck ticket, then a reply; a stop during a wave; the public log searched for ticket text.

## Docs

- `docs/setup.md`: "Try it" gains delegating a spec; "What happens" gains the spec rows.
- The implement and triage designs get a pointer to this document.

## Left to the builder

File layout (each role behind its own function, like the stations), how the workflow's jobs share setup steps, the planner's and merger's prompt wording, the per-ticket summary's format, session message wording, and how the orchestrator's state is rebuilt at the start of each job from Linear and git.
