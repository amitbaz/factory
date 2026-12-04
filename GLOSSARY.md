# Factory

An automated software engineering plant where an Owner delegates issues to a single representative (the Foreman, named **Hopper** by default), who routes each Order onto the right Production Line and coordinates specialist Stations to deliver verified work.

## Roles

**Factory**:
The automated software engineering plant that turns delegated Orders into verified deliverables (pull requests, specs, or research findings).
_Avoid_: Bot, platform, agent

**Owner**:
The person who delegates work to the Foreman and makes decisions at Decision Gates.
_Avoid_: User, client, requester

**Foreman**:
The Factory's single representative in the issue tracker (named **Hopper** by default). Receives delegated Orders, selects the Line, coordinates Stations, owns every tracker write, and speaks to the Owner in first person.
_Avoid_: Bot, dispatcher, orchestrator

## Floor Structure

**Line** *(full: **Production Line**)*:
An end-to-end sequence of Stations and Gates that turns an Order into a specific deliverable (such as shipping a Ticket, shipping a Spec, breaking down an idea, or researching a question).
_Avoid_: Workflow, pipeline, mode, procedure

**Station**:
A self-contained specialist unit with one responsibility, one prompt, and a typed result. A Station never contacts the issue tracker or knows which Line invoked it.
_Avoid_: Machine, step, droid, minion, pass

**Run**:
One unattended execution started by an Owner action (delegation or reply), continuing across Stations until the Line completes its deliverable or stops at a Decision Gate.
_Avoid_: Session

**Session**:
The conversation thread attached to an Order in the issue tracker where the Owner and Foreman exchange progress, questions, and decisions across Runs.
_Avoid_: Thread, chat, run

**Checklist**:
The list of a Run's Stations on its Session (Linear's agent `plan`), each pending, in progress, completed or canceled. Not the plan Station, which plans a spec's wave.
_Avoid_: Plan, todo list

**Live line**:
One replaceable line on the Session saying what a Station's agent is doing now.
_Avoid_: Feed, log

**Milestone**:
A permanent line on the Session that ends a Station and the agent's turn.

**Check-in**:
A short line the Foreman posts when a Session has been quiet for 20 minutes, so it never goes stale.

**Decision Gate**:
A point where the Foreman pauses the Run and asks the Owner in the Session (missing information, design proposal, blocked question, or pull request review).

**Quality Gate**:
An automated check inside a Run (test suite, typecheck, merge check, or review Station) that requires no Owner action.

## Work & Spec Scheduling

**Order**:
Any issue delegated to the Foreman to start or continue a Run.

**Ticket**:
A single actionable issue with no open sub-issues, either standalone or a direct sub-issue of a Spec.
_Avoid_: Sub-ticket, task, card, story

**Spec**:
A parent issue with one or more open sub-issues (its Tickets), ordered by blocking links and delivered together as a single pull request.
_Avoid_: Epic, parent ticket, project

**Wave**:
One parallel batch of ready Tickets built and merged together while shipping a Spec.
_Avoid_: Batch, phase, stage

**Ready**:
A Ticket inside a Spec that is not merged, Done, or Canceled, and whose blockers inside the Spec are merged, Done, or Canceled (and whose blockers outside the Spec are Done or Canceled).

**Merged**:
A Ticket whose changes are recorded on the Spec's integration branch.

**Busy elsewhere**:
An unmerged Ticket inside a Spec that is already In Progress or In Review outside the current Wave; its dependents wait until it is Done or Canceled.

**Set aside**:
A Ticket in a Spec that ended the Run stuck, failed, stopped individually, or unmerged, together with every Ticket that depends on it.
