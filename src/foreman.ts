import { z } from "zod";
import { addLink, getSession, postActivity } from "./agent-session.ts";
import type { DispatchPayload } from "./github-app.ts";
import {
  addEyes, appUserId, clearDelegate, getChildren, getComment, getTicket,
  leftStartedAfter, postComment, removeLabel, setState, type Gql,
} from "./linear.ts";
import { startSpecWave, type ShipSpecDeps, type SpecWaveResult } from "./lines/ship-spec/start.ts";
import { shipTicket, type ShipTicketDeps, type ShipTicketResult } from "./lines/ship-ticket.ts";
import type { chooseBranch } from "./outcome.ts";

export const PR_SETTING = "If this is the first run, check that Settings › Actions › General › Allow GitHub Actions to create and approve pull requests is on.";
export const CI_NOTE = "CI on this pull request waits for approval: the GitHub App token could not be made. Check the repository's FACTORY_APP_ID and FACTORY_APP_PRIVATE_KEY secrets, and that the App has the Pull requests (Read and write) permission, accepted on its installation. The run's log shows which failed.";

const WORKFLOW_NOTE = "They change files in .github/workflows, which I am not allowed to push: a ticket must not be able to change what runs with the repository's secrets. Apply this patch by hand, or reply asking me to do it without changing those files.";
const PATCH_LIMIT = 30_000;

// After a failed push: why, when the cause is a workflow file, with the patch for a person to apply.
export async function workflowNote(
  git: { workflowPatch(branch: string): Promise<string | null> },
  branch: string,
  log: (step: string, err?: unknown) => void,
) {
  let patch: string | null;
  try { patch = await git.workflowPatch(branch); } catch (err) { log("reading the commits", err); return ""; }
  if (patch === null) return "";
  if (patch.length > PATCH_LIMIT) return WORKFLOW_NOTE.replace("Apply this patch by hand", "The patch is too large to show here; make the change by hand");
  const fence = "`".repeat(Math.max(3, ...[...patch.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${WORKFLOW_NOTE}\n\n${fence}diff\n${patch}\n${fence}`;
}

export const payloadSchema = z.object({
  issueId: z.uuid(),
  issueIdentifier: z.string(),
  sessionId: z.uuid(),
  requestedAt: z.iso.datetime({ offset: true }),
  // A spec run's next wave: the spec's state before the run, and the tickets it set aside.
  // Ids only: this payload is a job output and a dispatch.
  spec: z.object({ priorStateId: z.uuid(), setAside: z.array(z.uuid()) }).optional(),
});
export type Payload = z.infer<typeof payloadSchema>;
export type SpecCarry = { priorStateId: string; setAside: string[] };

export const runStateSchema = z.object({
  issueId: z.string(),
  sessionId: z.string(),
  todoStateId: z.string(),
  inProgressStateId: z.string().nullable(),
  reported: z.boolean(),
  // A spec builder's ticket: the spec's session hears from the merge job, not from cleanup.
  quiet: z.boolean().optional(),
});
export type RunState = z.infer<typeof runStateSchema>;

export type AgentInput = { branch: string; prompt: string; setup: string; signal: AbortSignal };

export const bindLinear = (gql: Gql) => ({
  appUserId: () => appUserId(gql),
  getTicket: (issueId: string) => getTicket(gql, issueId),
  getChildren: (issueId: string) => getChildren(gql, issueId),
  getComment: (id: string) => getComment(gql, id),
  getSession: (sessionId: string) => getSession(gql, sessionId),
  leftStartedAfter: (issueId: string, since: string) => leftStartedAfter(gql, issueId, since),
  setState: (issueId: string, stateId: string) => setState(gql, issueId, stateId),
  clearDelegate: (issueId: string) => clearDelegate(gql, issueId),
  addEyes: (issueId: string) => addEyes(gql, issueId),
  postComment: (issueId: string, body: string) => postComment(gql, issueId, body),
  removeLabel: (issueId: string, labelId: string) => removeLabel(gql, issueId, labelId),
  addLink: (sessionId: string, label: string, url: string) => addLink(gql, sessionId, label, url),
  postActivity: (sessionId: string, a: Parameters<typeof postActivity>[2]) => postActivity(gql, sessionId, a),
});
export type Linear = ReturnType<typeof bindLinear>;

export type GitDeps = {
  lookBranch: Parameters<typeof chooseBranch>[1];
  exists(branch: string): boolean;
  head(branch: string): Promise<string>;
  prepareBranch(choice: ReturnType<typeof chooseBranch>, base?: string): Promise<string>;
  countCommits(start: string | null, branch: string): Promise<number>;
  push(branch: string, token?: string): Promise<void>;
  workflowPatch(branch: string): Promise<string | null>;
  track(branch: string): Promise<void>;
  merge(into: string, from: string, message: string): Promise<boolean>;
  trailers(branch: string): Promise<string[]>;
  contains(branch: string, ref: string): Promise<boolean>;
  deleteRemote(branch: string, token?: string): Promise<void>;
  dispatch(payload: Payload): Promise<void>;
};

export type PrDeps = {
  create(a: { branch: string; title: string; body: string }, token?: string): Promise<string>;
  update(n: number, a: { title: string; body: string }, token?: string): Promise<string>;
};

// What the run hands each station: who the app is, the session so far, and its agent watch,
// which enforces the station's time limit and stops the agent when the person stops the run.
export type Kit = {
  me: string;
  messages: Awaited<ReturnType<Linear["getSession"]>>["messages"];
  watch<T>(branch: string, prompt: string, limitMs: number, agent: (a: AgentInput) => Promise<T>): Promise<T>;
  log: (step: string, err?: unknown) => void;
};

// Sessions are reused, so a stop or dismissal from before the request belongs to an earlier run.
export function sessionStopped(
  s: Pick<Awaited<ReturnType<Linear["getSession"]>>, "stopRequestedAt" | "dismissedAt">,
  requestedAt: string,
) {
  const after = (at: string | null) => at !== null && Date.parse(at) > Date.parse(requestedAt);
  return after(s.dismissedAt) || after(s.stopRequestedAt);
}

// Moves the ticket only if it is still where the run put it, so a person's move stands.
export async function leaveInProgress(
  linear: Pick<Linear, "getTicket" | "setState">,
  state: Pick<RunState, "issueId" | "inProgressStateId">,
  to: string,
) {
  if (!state.inProgressStateId) return;
  const { state: current } = await linear.getTicket(state.issueId);
  if (current.id === state.inProgressStateId) await linear.setState(state.issueId, to);
}

// Runs after a failed or cancelled job, in case the active Line could not report.
export async function cleanup(
  state: RunState | null,
  payload: DispatchPayload,
  deps: { linear: Pick<Linear, "getTicket" | "setState" | "postActivity">; runUrl: string },
): Promise<void> {
  if (state?.reported) return;
  if (state?.quiet) return leaveInProgress(deps.linear, state, state.todoStateId);
  try {
    if (state) await leaveInProgress(deps.linear, state, state.todoStateId);
  } finally {
    await deps.linear.postActivity(payload.sessionId, {
      type: "error",
      body: `The run ended before it could report a result.\n\nRun: ${deps.runUrl}\n\nReply to try again.`,
    });
  }
}

export type LineId = "ship-ticket" | "ship-spec";

// Three-tier Line routing seam:
// Tier 1 (structure & continuation, 0s): spec continuations and issues with open sub-issues -> ship-spec.
// Tier 2 (explicit Line labels, 0s) and Tier 3 (intent classification) plug in here as new Lines arrive.
export function selectLine(input: { isSpecContinuation: boolean; hasOpenChildren: boolean }): LineId {
  if (input.isSpecContinuation || input.hasOpenChildren) return "ship-spec";
  return "ship-ticket";
}

export type { ShipSpecDeps, ShipTicketDeps, ShipTicketResult, SpecWaveResult };
export type ForemanDeps = ShipSpecDeps;
export type StartResult = { mode: "ticket"; result: ShipTicketResult } | SpecWaveResult;

const isFinishedState = (type: string) => type === "completed" || type === "canceled";

export async function startOrder(payload: Payload, deps: ForemanDeps): Promise<StartResult> {
  if (payload.spec) {
    selectLine({ isSpecContinuation: true, hasOpenChildren: false });
    return startSpecWave(payload, deps);
  }
  const children = await deps.linear.getChildren(payload.issueId);
  const line = selectLine({
    isSpecContinuation: false,
    hasOpenChildren: children.some((c) => !isFinishedState(c.state.type)),
  });
  if (line === "ship-spec") return startSpecWave(payload, deps, children);
  return { mode: "ticket", result: await shipTicket(payload, deps) };
}
