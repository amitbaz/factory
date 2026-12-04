// What the suite needs from Linear and GitHub. The real clients are in linear.ts and github.ts;
// tests inject fakes, as the foreman's tests do.
import type { Ticket } from "../linear.ts";

export type Run = {
  id: number; url: string; event: string;
  status: string;                // queued, in_progress, completed, ...
  conclusion: string | null;     // success, failure, action_required, ...
};

export type PullRequest = { number: number; url: string; headRef: string; headSha: string; author: string };

export type Lock = { note: string; createdAt: number };

export type E2eGitHub = {
  readFile(repo: string, path: string): Promise<{ content: string; sha: string } | null>;
  writeFile(repo: string, path: string, content: string, sha: string, message: string): Promise<void>;
  // false when the lock is already held. Atomic: the lock is a ref, and creating a ref that exists fails.
  createLock(repo: string, note: string): Promise<boolean>;
  readLock(repo: string): Promise<Lock | null>;
  deleteLock(repo: string): Promise<void>;
  // The most recent runs started by repository_dispatch, newest first.
  dispatchRuns(repo: string): Promise<Run[]>;
  run(repo: string, id: number): Promise<Run>;
  cancelRun(repo: string, id: number): Promise<void>;
  runLog(repo: string, id: number): Promise<string>;
  openPrs(repo: string): Promise<PullRequest[]>;
  closePr(repo: string, number: number): Promise<void>;
  deleteBranch(repo: string, branch: string): Promise<void>;
  runsForSha(repo: string, sha: string): Promise<Run[]>;
};

// Ids the suite resolves before it touches the target, so missing labels or users fail first.
export type LinearIds = { teamId: string; markerLabelId: string; repoLabelId: string; foremanId: string };

export type E2eLinear = {
  resolve(c: { linearTeam: string; markerLabel: string; repoLabel: string; foreman: string }): Promise<LinearIds>;
  createIssue(i: { teamId: string; title: string; description: string; labelIds: string[] }): Promise<{ id: string; identifier: string; url: string; branchName: string }>;
  delegate(issueId: string, userId: string): Promise<void>;
  ticket(issueId: string): Promise<Ticket>;
  deleteIssue(issueId: string): Promise<void>;
};
