import type { Ticket } from "./linear.ts";
import { MISSING } from "./voice.ts";

export type Label = { id?: string; name: string; parent: string | null };
export type Checkable = {
  delegateId: string | null; stateType: string; labels: Label[];
  parent: Ticket["parent"]; blockers: Ticket["blockers"];
};
export type Check = { ok: true; repo: string } | { ok: false; missing: string[] };

export const DESIGN_LABEL = "design";
export const hasDesignLabel = (labels: Label[]): boolean => labels.some((l) => l.name === DESIGN_LABEL);
export const designLabelId = (labels: Label[]): string | null => labels.find((l) => l.name === DESIGN_LABEL)?.id ?? null;

const REPO = /^repo:([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;

// Linear stores `repo:owner/name` as child `owner/name` under parent `repo`,
// so try the label name and both parent joins.
function repoOf(label: Label): string | null {
  const candidates = [
    label.name,
    label.parent && `${label.parent}:${label.name}`,
    label.parent && `${label.parent}/${label.name}`,
  ];
  for (const c of candidates) {
    const m = c && REPO.exec(c);
    if (m && m[2] !== "." && m[2] !== "..") return `${m[1]}/${m[2]}`;
  }
  return null;
}

export const reposOf = (labels: Label[]): string[] => labels.map(repoOf).filter((r): r is string => r !== null);

// One repo label, naming this repository: the rule every run applies before it writes anything.
export function forRepo(labels: Label[], repo: string): boolean {
  const repos = reposOf(labels);
  return repos.length === 1 && sameRepo(repos[0], repo);
}

export const START_STATES = ["triage", "backlog", "unstarted"];

export function checkConditions(ticket: Checkable, appUserId: string): Check {
  const missing: string[] = [];
  const delegated = ticket.delegateId === appUserId;
  if (!delegated) missing.push(MISSING.delegate);
  if (delegated && ticket.stateType === "started") missing.push(MISSING.started);
  else if (!START_STATES.includes(ticket.stateType)) missing.push(MISSING.state);
  const repos = reposOf(ticket.labels);
  if (repos.length === 0) missing.push(MISSING.repoLabel);
  if (repos.length > 1) missing.push(MISSING.oneRepoLabel(repos.length));
  const { parent } = ticket;
  if (parent) {
    const open = ticket.blockers.filter((b) => b.stateType !== "completed" && b.stateType !== "canceled");
    if (parent.delegateId === appUserId && parent.stateType === "started")
      missing.push(MISSING.specBusy(parent));
    else if (open.length > 0)
      missing.push(MISSING.blockers(open, parent));
  }
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, repo: repos[0] };
}

export function sameRepo(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
