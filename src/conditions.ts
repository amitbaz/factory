export type Label = { name: string; parent: string | null };
export type Checkable = { delegateId: string | null; stateType: string; labels: Label[] };
export type Check = { ok: true; repo: string } | { ok: false; missing: string[] };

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

export function checkConditions(ticket: Checkable, appUserId: string): Check {
  const missing: string[] = [];
  if (ticket.delegateId !== appUserId) missing.push("Delegate the ticket to this app.");
  if (ticket.stateType !== "unstarted") missing.push("Move the ticket to Todo (an unstarted state).");
  if (!ticket.labels.some((l) => l.name === "ready-for-agent"))
    missing.push('Add the "ready-for-agent" label.');
  const repos = ticket.labels.map(repoOf).filter((r): r is string => r !== null);
  if (repos.length === 0) missing.push("Add a repo label such as repo:owner/name.");
  if (repos.length > 1) missing.push(`Keep only one repo label (found ${repos.length}).`);
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, repo: repos[0] };
}

export function sameRepo(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
