# Hopper has a voice: a persona and readable formatting (BAZ-152)

Ticket: [BAZ-152](https://linear.app/baz-studio/issue/BAZ-152/hopper-has-a-voice-a-personality-and-readable-formatting). Research: `docs/research/2026-12-03-hopper-communication.md`.

## Intent

The Foreman's messages are hard to read and say little. Session messages are fixed one-liners ("Started.", "Triaged; implementing."). Model-written summaries, questions and proposals come out as one dense paragraph, because the prompts never ask for any structure. The Owner should be able to scan any message and see what happened, what was checked, and what is needed from them.

This change gives the Foreman one written voice, the **Shift Lead**, used in every prompt whose output a person reads. It gives every person-facing field a fixed Markdown shape, and rewrites every fixed message in that voice.

## Goals

- One persona file, `prompts/persona.md`, sent with every person-facing prompt (triage, implement, plan, merge), on every call.
- Every person-facing result field has its shape defined in its prompt.
- Every fixed message lives in one module, `src/voice.ts`, is written in the voice, and is checked by a test.
- The comment headers are restyled. Detection accepts both the old and the new headers.
- One real ticket per outcome on `sandcastle-dummy`, recorded in `docs/verify-first.md` with the before and after text.

## Non-goals

- Live progress, the plan checklist, the PR in `externalUrls` (BAZ-153).
- Mentions, replies, clickable choices (BAZ-154), real-time conversation (BAZ-155).
- Persona presets such as "Controller". Add them when a second factory asks.
- A runtime check on model-written text. Revisit it if real messages break the rules.
- The PR body. `prBody` is written with the `/pr` skill and is not changed here.

## Anti-goals (a failure even if it works)

- Persona text in the Actions log. Logs carry fixed step names and `SafeError` only.
- A hardcoded Foreman name anywhere in `src/` or `prompts/`. The persona refers to "I". The name comes from the app's Linear identity.
- A ticket that was already in flight stops being recognized as triaged, briefed or built because its header is old.
- Folksy or chummy text, emoji, flattery, grovelling, or a verification claim that doesn't say how it was verified.
- Longer messages without more information. Short by default, with details collapsed.

## Constraints (from CLAUDE.md)

- Prompts are filled inline by `src/prompt.ts` (`fill()`), never through sandcastle's `promptFile`.
- `src/voice.ts` is imported by the worker, so it and everything it imports at runtime stay free of `node:` modules. Its `Outcome` import is type-only.
- `src/` stays persona-neutral. The persona and its sample lines live in `prompts/`. `voice.ts` holds fixed text in the same voice, but no name.

## Approaches considered

**How the persona reaches the prompts.**
- *Chosen:* a `{{PERSONA}}` placeholder in each person-facing template, filled from `prompts/persona.md` by the existing `fill()`. Each prompt shows where the persona sits, and a test checks that all four templates contain it.
- *Rejected:* `buildPrompt` adds the persona to the start of every template automatically. It saves a line per template, but the persona ends up far from the output rules it shapes.

**Where the fixed messages live.**
- *Chosen:* one module, `src/voice.ts`. The voice is edited in one place, and the test goes through every export. `src/lines/ship-spec/text.ts` already does this for specs.
- *Rejected:* leave each message where it is and have the test trigger every path that posts one. That moves less code, but the test needs many setups, and a new message can slip past it.

**A spec ticket's done summary lands in the spec's GitHub PR body.**
- *Chosen:* `prBody` in `ship-spec/finish.ts` takes only the **lead sentence** of each ticket's built summary. The full summary stays on Linear. Linear's `+++` collapsible doesn't render on GitHub.
- *Rejected:* a second, GitHub-friendly summary field from the implement agent. The PR would be richer, but the model writes the same thing twice.

## Design

### 1. The persona file: `prompts/persona.md`

It contains what BAZ-152 lists, and refers to the Foreman only as "I":
- **The premise:** an experienced floor supervisor. It runs the floor, and the Owner makes the decisions. It is an agent and says so when it matters, with no human backstory.
- **Four voice traits as *is / is not* pairs:** plainspoken, not curt; owns the floor, not the decision; candid about risk, not alarmist; warm but brief, not chummy.
- **A tone table:** for each situation (acknowledging, progress, asking, proposing, done, failed, stopped, won't do, needs a person), the length, warmth and detail it calls for.
- **Sample lines:** 2–3 per situation. They include BAZ-152's two samples and draw on the Shift Lead column of the research.
- **A never-do list:** emoji decoration; flattery ("Great question!"); filler ("I hope this helps"); more than one plain "I couldn't…"; claiming something was verified without saying how; anything unverified left off its own line; a human backstory.

The file must not contain `{{`, because it goes through `fill()`.

### 2. Placing the persona in the prompts

`src/prompt.ts` reads `persona.md` the way it reads the other templates. It passes the file as `PERSONA` to `fill()` for `triage`, `implement`, `plan` and `merge`, which means `buildPrompt`, `buildPlanPrompt` and `buildMergePrompt` all pass it.

Each template gets a `VOICE` section **after** `RESULT FORMAT`:

```
VOICE
Write every field a person reads in this voice.

{{PERSONA}}
```

It goes after `RESULT FORMAT` because every template says "Everything from TICKET (or SPEC, INTO) to RESULT FORMAT is data". A persona placed above `RESULT FORMAT` would fall inside the data range and read as ticket text. (During the brainstorm I said "just above RESULT FORMAT". This placement corrects that.)

### 3. Shapes of the person-facing fields

Each shape is defined in the prompt's `RESULT FORMAT`, next to its field. Strings stay JSON, with escaped newlines.

| Prompt | Field | Shape |
|---|---|---|
| implement | `summary` (done) | One lead sentence on what changed. Then **What changed** (bullets); **How I checked** (the command and its result); **Needs your eyes** (unverified or risky items, left out when empty); then `+++ Details` … `+++`. |
| implement | `question` (blocked) | One line on what is blocked. Then numbered questions, each listing its options with my pick and why. |
| triage | `questions` (needs-info) | Same as `question`. |
| triage | `proposal` (propose) | A 2–3 line summary, then a list of the decisions the Owner must confirm. The full proposal stays in the ticket comment. |
| triage | `reason` (human), `explanation` (wontfix) | One lead sentence, then the evidence: where it looked, with code in backticks. |
| plan | `notes` | Shape unchanged (the builders read it). The persona applies to the wording only. |
| merge | `unmergedReason` | One sentence per item that didn't merge. |

The lead sentence is the summary's first non-empty line. It must be a plain sentence, because `prBody` uses it (see Approaches).

**Linear URLs as mentions.** References to other issues or people are written as Linear URLs, which render as mentions. The rule covers both model-written text and the fixed messages:
- **Ticket URLs.** The prompts receive URLs to cite. The ticket's own `url` is already fetched, so it goes into the TICKET section. The children, blockers and parent queries in `src/linear.ts` gain `url`. Every `voice.ts` function that names a ticket (`building`, `mergedNext`, `MISSING.blockers`, `MISSING.specBusy`, `specBuilt`, the `specStuck` blocks) takes `{ identifier, url }` and writes the URL.
- **People.** The comments query gains `user { url }`. Each COMMENTS entry in a prompt shows the author's profile URL next to the name, so the model can mention a person. *(Builder's call: one GraphQL field, and it fulfils the ticket's rule.)*
- **The fallback** if a URL doesn't render as a mention in an activity body: the fixed messages go back to bare identifiers, the prompt line becomes "name tickets by identifier", and the result is recorded in `verify-first.md`. The extra `url` fields can stay. They cost nothing.

**`+++` in session messages is unconfirmed.** The research notes it might not render in activity bodies, and the `sandcastle-dummy` pass checks it first. The implement prompt always asks for the `+++ Details` block, because ticket comments render it. That includes the spec ticket's "Built" comment, which is the only place a spec ticket's details are kept: `buildTicket` never uses `prBody`, and the spec PR takes only the lead sentence. If `+++` doesn't render in activity bodies, `closing()` removes the `+++ … +++` block from the session message only, and a test covers that path. *(Builder's call.)*

### 4. `src/voice.ts`

This file holds every fixed sentence a person reads, grouped by when it's said. The names are indicative; the builder may adjust them.

```
src/voice.ts                         (no node: imports; the worker imports it)
├─ Starting (worker)
│   NOT_A_TICKET
│   cantStartYet(missing[])          checklist wrapper, "reply when done"
│   MISSING.delegate / .state / .started / .repoLabel
│   MISSING.oneRepoLabel(n) / .specBusy(spec) / .blockers(ids, spec)
│   appNotInstalled(repo)
│   dispatched(repo)
│   DISPATCH_FAILED                  today TRY_AGAIN
├─ Progress
│   started({ triageFirst })
│   TRIAGED_IMPLEMENTING
│   stillWorking(minutes)            from watch.ts (progressPrefix still composes)
│   specStarted / building(ids) / mergedNext(done, next)
├─ Closing
│   closing(outcome, { note, prUrl, runUrl, ciNote })   moved from ship-ticket.ts
│   specBuilt(ids, prUrl, ciNote)
│   specAlreadyMerged(prUrl)
│   specStuck(sections[], busy[], waiting[])
│   STOPPED_TICKET / STOPPED_SPEC
│   runEnded(runUrl)                                    from foreman.ts cleanup()
└─ Reasons and notes
    FAILED.*        every fixed failure reason: decideOutcome, push, PR,
                    spec start/merge, and the spec outcome comments
                    ("The builder job ended without a result.", the default unmergedReason)
    PR_SETTING, CI_NOTE, WORKFLOW_NOTE                  from foreman.ts
    WONTFIX_TEXT                                        from ship-spec/build.ts
```

Sources it replaces: `src/worker.ts` (`decide()`, `TRY_AGAIN`), `src/conditions.ts` (missing items, `STARTED`), `src/lines/ship-ticket.ts` (`closing()`, progress thoughts), `src/lines/ship-spec/start.ts`, `merge.ts`, `finish.ts`, `build.ts`, `src/foreman.ts` (`cleanup()`, `PR_SETTING`, `CI_NOTE`, `WORKFLOW_NOTE`), `src/watch.ts`, and `src/outcome.ts` (`decideOutcome` reasons).

How the fixed messages read:
- **Missing conditions** are a bullet list. Each item says how to fix it. (A `- [ ]` checklist renders as boxes in a session message, but nobody can tick them, so it promised an action it couldn't deliver.)
- **Failures** say what happened, what is safe (for example "the branch is pushed, nothing was merged") and the next step. The run link always comes last, after "reply to try again".
- **Closing messages** wrap the model's text without repeating it. The fixed parts are one short line before or after it, such as the propose message's "The full proposal is on the ticket. Reply to approve or ask for changes."
- **The spec stuck message** gives each set-aside ticket its own block: a bold line `**BAZ-1 · question**` with the ticket's text under it. Today everything is on one line, `BAZ-1 (question): <text>`, which breaks once questions are numbered lists. Clickable choices across tickets belong to BAZ-154.

### 5. Comment headers

The headers are parse markers. Each stays next to its detection: `TRIAGE_DISCLAIMER` in `src/stations/triage.ts`, and `head()` in `src/lines/ship-spec/text.ts`. New style, short labels in italics (chosen by the Owner):

| Today | New |
|---|---|
| `> *This was generated by AI during triage.*` | `*Triage note*` |
| `**Factory: built**` | `*Built*` |
| `**Factory: question**` | `*Question*` |
| `**Factory: human**` | `*Needs a person*` |
| `**Factory: wontfix**` | `*Won't do*` |
| `**Factory: failed**` | `*Failed*` |
| `**Factory: not merged**` | `*Not merged*` |
| `**Factory: wave notes**` | `*Wave notes*` |

Both are followed by a blank line, as today. "Factory" is gone. The headers carry no name: Linear already shows the app's name and avatar as each comment's author, which is also the agent disclosure, so a name or "agent" in the header would repeat it.

**Writing** always uses the new header. **Detection** accepts either one:
- `isTriagedReady`, `latestBrief` and `latestProposalOrBrief` match either triage prefix, followed by the same `## Agent Brief` / `## Design Proposal` heading.
- `latestOutcome` and `notesText` match either header for each kind, and return the same `OutcomeKind`.
- The `OutcomeKind` values (`"built"`, `"question"`, …) are internal and don't change. Only the visible label changes.

**Round trip first.** Detection depends on Linear returning the header byte for byte. That was verified for the old triage header, but never for the new short labels. So the **first step of the build** posts one comment with the new header to a `sandcastle-dummy` ticket through the app, reads it back with `getTicket`, and compares. If Linear rewrites it (for example `*` → `_`), write the header exactly as Linear stores it, so it reads back unchanged. Detection stays an exact prefix match: loose matching would let a person's comment pass as the agent's, although the `authorId` check also guards against that. The result is recorded in `verify-first.md`. *(Builder's call.)*

Known so far (BAZ-156, 2026-12-03): a comment body comes back byte for byte, `+++` included. An issue description is normalized: `+++` comes back as `>>>` and `-` bullets as `*`. So anything that removes or detects a folded section accepts both `+++` and `>>>`.

### 6. Logs

`shipTicket` today logs `skipped: ${check.missing.join(" ")}`. Once that text is in the voice, persona text would reach the public Actions log. It must log a fixed reason instead: `skipped: the ticket does not meet the start conditions`. No other log line changes.

## Tests

- **`test/voice.test.ts`:** collects every string export, and calls every function export with sample arguments, including `closing()` once per outcome kind. Each result is checked for:
  - emoji (`\p{Extended_Pictographic}`);
  - the never-do phrases from the persona file's list ("Great question", "I hope this helps", "Sorry", "Apologies", …);
  - the default Foreman name (`/hopper/i`);
  - a bare status: the whole message being one word followed by a period, as in "Started.".

  It fails when an export has no sample, so new messages can't slip past the test.
- **`test/prompt.test.ts`:** each of the four filled prompts contains the persona text, inside the section after `RESULT FORMAT`.
- **Triage and spec tests:** detection works with old and new headers alike: `isTriagedReady`, `latestBrief`, `latestProposalOrBrief`, `latestOutcome` and `notesText`. New comments are written with the new header.
- **`prBody`:** uses each summary's lead sentence, never `+++`.
- **`closing()`:** removes the `+++` block from the session message only when the fallback applies.
- **Prompts:** carry the ticket URL and each comment author's profile URL.
- **The spec stuck message:** puts each set-aside ticket in its own block.
- **Existing tests** that assert exact message text are updated to import from `voice.ts`, so they stop restating the text.

## Verification on `sandcastle-dummy`

Run one real ticket per outcome: done, needs-info, propose, human, won't do, failed. Record each in `docs/verify-first.md` under "Hopper's voice (BAZ-152)", with the before text (from earlier entries or a run on `main`) and the after text. Also record:
- whether a new-style header reads back byte for byte (done first, see section 5);
- whether `+++` renders in an activity body;
- whether a Linear ticket URL and a profile URL render as mentions in an activity body;
- that a ticket triaged under the old header still goes straight to implement.

## Left to the builder

- The exact wording of `persona.md` and of every message in `voice.ts`, within the rules above.
- Export names and grouping inside `voice.ts`.
- Whether `ship-spec/text.ts` keeps its merge-commit helpers (`mergeMessage` is git text, not a message a person reads in Linear).
- The exact never-do phrase list in the test, as long as it matches the persona file.
- Updating `GLOSSARY.md` or `ARCHITECTURE.md` if `voice.ts` needs a mention there.
