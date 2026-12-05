# Implement → review loop and PR station: dropping Matt Pocock's skills

Date: 2026-12-04. Related: BAZ-171 (specialists and procedures), BAZ-165 (one sandbox per job).

## Why

The implement station is the only thing that ties the factory to Matt Pocock's skills. `prompts/implement.md` starts with `/implement` and tells the agent to write the PR body with `/pr`, so `setupCommand()` in `src/prompt.ts` installs the whole `mattpocock/skills` set, unpinned, from the latest version, in every sandbox of every station. The agent follows those skills as instructions while it holds the Claude token, so an upstream change reaches every factory unreviewed.

The skills were also built for a person at the keyboard. `/tdd` asks the user to confirm test seams; nobody is in the sandbox to confirm them. `/code-review` runs two reviewers, but the same agent that wrote the code decides what to do with their findings, so the review is advice the factory can neither see nor enforce.

We replace the skill with the factory's own stations and prompts: an **implement** station, a **review** station that sends work back until it passes or a cap is hit, and a **PR** station that writes the pull request from the finished work.

## Goals

- No skills are installed or named anywhere in the factory.
- An independent reviewer, with a fresh context, gates every ticket in both Lines, and the factory acts on its typed verdict.
- The PR body is written after review, from the final diff, in one format for ticket and spec PRs.
- Facts a person must see (the checks that ran, open review findings, the ticket link) are written into the PR by code, not left to an agent.

## Non-goals

- One sandbox per job (BAZ-165). It landed on `main` (#39) before this was built, so the stations run in the job's one sandbox: rounds cost agent time only. Nothing in this design depends on it. Two consequences for the build: the host moves a branch the sandbox holds with `git update-ref`, not `git branch -f`, and `~/.claude/skills` joins the agent config cleared between stations, since nothing is installed there any more.
- Resuming agent sessions between rounds (BAZ-155 follow-ups).
- Using the target repo's own `.claude/skills` or `.claude/agents` (BAZ-171, open question 1).
- A review of the merged spec branch as a whole.

## Anti-goals

- **A reviewer that nitpicks forever.** "A reviewer that's asked to find problems will always find something." Only blocking findings loop; style and judgement calls never block.
- **A reviewer that rubber-stamps.** Blocking criteria are hard rules, the implementer's report is treated as claims, and the reviewer is not told what to ignore.
- **Losing work to the gate.** A stuck loop, a failed review or a failed PR writer never throws away a usable branch.
- **A dependency swapped for another.** No new installed skill, plugin or package for this.

## Approaches considered

How the work is ordered against BAZ-165, since what gets built was settled first:

- **A. Build all three stations now, one sandbox per station as today. (Chosen.)** The loop is one function both Lines call; stations don't know how they're run, so BAZ-165 moves them into one sandbox later with no design change. Cost until then: more installs per run (an approved-first-time ticket installs 4 times: triage, implement, review, PR; the worst case 8). (Moot: BAZ-165 landed first.)
- **B. BAZ-165 first, then this.** Rounds cost only agent time, but dropping the skills waits on BAZ-165's open questions, and leftover files in a shared sandbox home (for example `~/.claude` hooks planted by an implementer that read untrusted text) would reach the reviewer.
- **C. Ship the new implement prompt and the PR station now, add the reviewer after BAZ-165.** Fastest way to drop the dependency, but PRs stay unreviewed until then.
- Rejected: **a reviewer subagent the implementer starts itself**, as `/code-review` does today. The factory can't see its verdict or enforce the loop, and sandcastle's `claudeCode()` can't define agents at launch.

The PR writer was also weighed as a **procedure** (a skill, in BAZ-171's terms) and as **part of the reviewer's output**. By BAZ-171's rule a skill holds know-how only some tickets need, and every finished run needs a PR, so it is contract and belongs to a Station. The reviewer-writes-it option fails in fix rounds (the re-review sees only the fix) and for specs (no spec-level reviewer).

## Decisions

### The flow

```text
ship-ticket:            [triage] → loop(ticket) → [pr] → push, open/update PR → In Review
ship-spec build job:    [triage] → loop(ticket)                → built comment
ship-spec merge job:    [merge] → … → [pr] (spec) → open/update the spec PR

loop(ticket):
  implement (full)                       ┐
  review (full)          approved? → done │ up to 3 reviews
  implement (fix: open blocking findings) │
  review (scoped: findings + fix diff)   ┘
  after the 3rd review with blocking findings still open → done, findings carried as open
```

- Review runs **per ticket**, in `ship-ticket` and in each spec build job. There is no review of the merged spec branch; the merge station already runs the repo's checks after merging.
- The cap is **3 reviews**: one full review and up to two scoped re-reviews, with a fix round before each re-review.
- **At the cap, the PR opens anyway.** Open blocking findings go under "Needs your eyes" in the Linear summary and into the PR's Review section, and the ticket moves to In Review as usual.

### Implement station

Our own prompt, no skills. The contract it carries (what `/implement` and `/tdd` said, adapted for a run with no person):

- Build what the brief describes; the brief is the contract (rules already in `prompts/implement.md` stay).
- Write a failing test first wherever behavior can be tested, at the public interface, one behavior at a time. Pick the seams yourself and name them in the summary; there is no one to confirm them with.
- For a bug, reproduce it first.
- Run the typechecker and single test files as you go, and the repo's full checks (its docs say which) at the end of every round.
- Never weaken, delete or rewrite an existing test to make it pass. Keep the change to what the brief asks.
- Commit on the current branch.

Result: `done` or `blocked`, as today, minus `prTitle` and `prBody`, plus a typed `checks` list: each check's exact command and its result, including any test that failed before the change and passes after. `summary` (the Linear text) stays with the implementer and must describe the whole change on the branch, not just the latest round.

In a fix round the prompt also carries the open blocking findings, verbatim. The agent is fresh each round (no session resume).

### Review station

A fresh agent on the ticket branch. Inputs: ticket, brief, comments and wave notes (as implement gets them), the commit range to review as SHAs, the implementer's latest `summary` and `checks` (labelled as claims to verify, not facts), and in a re-review the findings under verification.

It judges two things, reported separately:

- **Brief:** what the brief asked for that is missing, partial or built wrong; what was built that wasn't asked for.
- **Standards:** where the diff breaks a rule written in the repo (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md` and similar). Each such finding quotes the rule and names the file it comes from.

Blocking is a hard rule; a finding blocks only when it is one of these:

1. An acceptance criterion of the brief is missing or wrong.
2. A bug the diff introduced, provable from the code without unstated assumptions about inputs, that the author would fix if told.
3. A written repo rule broken, quoted.
4. Tests weakened to pass, tests that assert nothing, or a reported check that failed.

Everything else is non-blocking: smells, style, coverage that "could be broader", over-engineering opinions. Only problems the diff introduced count. "No findings" is a valid answer.

A re-review verdicts each earlier finding addressed or not, and checks the fix diff for new breakage; anything it notices outside the fix diff is non-blocking.

Read-only: the reviewer must not change files or commit. Code enforces it after the run: if the branch head moved or the work tree is dirty, it resets to the pre-review head and counts the review as failed.

Result (shape for the builder to finalize): a list of findings, each with `blocking`, `axis` (`brief` / `standards`), location, and text. Approved means no blocking findings.

### PR station

A fresh agent that runs once the loop has ended: in `ship-ticket` on the ticket branch, and in the spec's merge job on the spec branch (replacing the body `finish.ts` builds from lead sentences). Inputs: the ticket or spec (and, for a spec, its tickets' briefs and built summaries), the full diff of what the PR carries, and the implementer's summary.

It writes only the parts that need judgement; code assembles the rest:

```markdown
<title: imperative, stands alone>                    (agent)

<what and why, 1–3 sentences>                        (agent)

## Summary
<smallest picture that makes the change clear:       (agent)
 pseudocode, call tree, file tree, diff sketch or Mermaid>

## Decisions
- <choices the code doesn't show, rejected options>  (agent; left out if none)

## Evidence
- <command>: <result>                                (code, from the implementer's `checks`)

## Merge danger
**Door:** one-way / two-way: <why>                   (agent)
**Blast radius:** <scope>
<weak spots>

## Review
Approved after N rounds. | ⚠️ Still open after 3 rounds: <findings>   (code, from the review result)
<details><summary>Non-blocking notes (K)</summary>…</details>

Linear: <identifier>                                 (code)
```

A spec PR has the same layout plus a Tickets list (one line and the review outcome per ticket); Summary and Merge danger cover the whole spec.

### Everything that leaves with the skills

- `setupCommand()` installs only the repo's packages. The factory Node that was put first on `PATH` only for the skills step goes with it.
- `/implement` and `/pr` disappear from `prompts/implement.md`. Triage, plan and merge never used skills.
- `docs/setup.md` stops saying skills are installed on each run.

## Constraints (from `CLAUDE.md` invariants)

- Prompts are Markdown in `prompts/`, filled by `src/prompt.ts`, passed inline. Ticket text, findings and diffs go in verbatim inside the data section, after the rules, as today.
- Anything the agent types into a shell carries only shell-safe tokens: the review range goes in as SHAs, never branch names built from the ticket title.
- Logs carry fixed step names only ("running the reviewer", "review round 2"), never finding text.
- `src/` stays persona-neutral. Text a person reads follows `prompts/persona.md`; fixed text lives in `src/voice.ts`.
- Spec jobs share IDs only through outputs and artifacts. A spec ticket's review outcome reaches the spec PR through the existing channel, the ticket's built comment in Linear, and code (not the PR agent) writes it into the spec PR's Review section.
- The reviewer's verdict is a quality gate, not a security boundary. The diff it reads came from an agent that read untrusted text; the person's PR review stays the gate.

## My calls (correct any of these)

- **Models:** implement and review on Opus (judgement matters most in the reviewer); PR on Sonnet. Timeouts: review 30 min, PR 15 min.
- **Review range:** what the PR would deliver: from the default branch's merge base for a ticket, from the spec branch for a spec ticket. On a rerun of a ticket with an open PR, the whole PR is reviewed again.
- **Implementer blocked during a fix round:** the loop ends there; the PR opens with the open findings and the implementer's question under "Needs your eyes". The work is already committed.
- **Reviewer fails** (timeout, bad output, or it moved the branch): the loop ends; the PR opens with a fixed "the automated review didn't run" note.
- **PR station fails:** code writes a fallback body (ticket title, the implementer's summary, Evidence, Review, link). A missing write-up never fails a run.
- **Spec PR Evidence:** each spec ticket's `checks` travel in its built comment, next to its review outcome, and code lists them per ticket in the spec PR. When the merge station runs (two or more tickets in a wave), its result gains the same `checks` list for the merged branch, shown too. A single-ticket wave merges with plain `git merge` and adds no checks of its own.
- **Time budget.** Today `start` and `build` steps are capped at 170 minutes, and triage (30) + implement (120) + review (30) + PR (15) already exceeds that before installs; a killed step loses unpushed commits. So:
  - Raise the `start` and `build` step timeouts to 340 minutes (jobs 355, under GitHub's 6-hour limit), and the `merge` step to 110 (job 120), which must now hold the merge station (60) and the PR station (15) plus installs. Timeouts are caps; minutes are only spent when used.
  - Fix rounds use a shorter implement limit: 45 minutes.
  - The loop has a deadline. Before each review or fix round it checks the time left against that round plus a reserve for the PR station and the push; when the round won't fit, the loop ends as at the cap (review not run, or findings carried as open). The PR station gets what is left of its reserve.
- **Ending without approval inside a spec.** A spec ticket whose loop ends at the cap, with the implementer blocked in a fix round, or with a failed review, counts as **built**: it merges into the spec branch and its dependents go ahead. Its open findings (and any question) travel in the built comment and appear in the spec PR's Review section. Only a `blocked` result from the first implement round sets the ticket aside, as today.
- **Single ticket blocked in a fix round:** reported as done, not blocked: the PR opens, the ticket moves to In Review, and the question sits under "Needs your eyes". The closing message doesn't ask for a reply, so the work continues through PR review rather than a reply-triggered rerun.
- **Stop:** checked between stations, as between triage and implement today; a stop mid-loop behaves like a stop mid-implement today.
- **No smell baseline in blocking.** Matt's Fowler-smell list may appear only as non-blocking notes.

## Left to the builder

- Exact result schemas, and whether the full review and the re-review share one prompt (a findings section that is empty for a full review) or use two.
- Where the shared loop function lives, given that a Station never knows which Line called it and the loop is Line logic.
- The git helpers needed for the read-only check and reset.
- How the review outcome is written into and read back from a spec ticket's built comment.
- Test coverage through injected deps, as for the existing stations and Lines.
- Docs: `ARCHITECTURE.md` (stations and flow), `GLOSSARY.md` if a term changes, `docs/setup.md`, `docs/verify-first.md` (a real ticket run and a real spec run on `sandcastle-dummy`, including one that hits the cap), and a note on BAZ-171 that this answers its question 3.
