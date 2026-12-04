// Git and GitHub calls on the target checkout. No shell, a minimal child env, and the
// GitHub token only in the env of the child that needs it.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { sameRepo } from "./conditions.ts";
import type { Pr } from "./outcome.ts";
import type { GitDeps, PrDeps } from "./foreman.ts";
import { SafeError } from "./safe-error.ts";

export type GitConfig = {
  targetDir: string; tempDir: string; repo: string; serverUrl: string; defaultBranch: string; token: string;
};
type Gh = (args: string[], input?: object, token?: string) => string;

// stdio is piped so a child's output never reaches the Actions log.
function exec(file: string, args: string[], o: { cwd: string; env?: Record<string, string>; input?: string }): string {
  return execFileSync(file, args, {
    cwd: o.cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...o.env },
    input: o.input ?? "",
    stdio: "pipe",
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
  }).toString().trim();
}

// `remove` deletes the remote branch instead.
export function pushCommand(serverUrl: string, repo: string, token: string, branch: string, remove = false) {
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    args: ["push", `${serverUrl}/${repo}.git`, `${remove ? "" : `refs/heads/${branch}`}:refs/heads/${branch}`],
    env: {
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${serverUrl}/.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    },
  };
}

type PrRow = { number: number; state: string; merged_at: string | null; repo: string | null };

export function choosePr(rows: PrRow[], repo: string): Pr | null {
  const own = rows.filter((r) => r.repo !== null && sameRepo(r.repo, repo)).sort((a, b) => b.number - a.number);
  const row = own.find((r) => r.state === "open") ?? own[0];
  if (!row) return null;
  return { number: row.number, state: row.state === "open" ? "OPEN" : row.merged_at ? "MERGED" : "CLOSED" };
}

// The commit author for the App's commits: its bot account, by its no-reply address.
export function botIdentity(slug: string, id: number): { name: string; email: string } {
  return { name: `${slug}[bot]`, email: `${id}+${slug}[bot]@users.noreply.github.com` };
}

export function createGh(c: GitConfig): Gh {
  return (args, input, token) =>
    exec("gh", ["api", ...args, ...(input ? ["--input", "-"] : [])], {
      cwd: c.tempDir, env: { GH_TOKEN: token ?? c.token }, input: input && JSON.stringify(input),
    });
}

export function createGit(c: GitConfig, gh: Gh): GitDeps {
  const git = (args: string[], env?: Record<string, string>) =>
    exec("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: c.targetDir, env });

  // `--branch` also expands @{-1}, so the name must come back unchanged.
  function checkName(branch: string) {
    let ok = false;
    try { ok = !branch.startsWith("-") && git(["check-ref-format", "--branch", branch]) === branch; } catch { /* invalid */ }
    if (!ok) throw new SafeError("Invalid branch name");
  }

  function exists(branch: string) {
    checkName(branch);
    const ref = `refs/remotes/origin/${branch}`;
    return git(["for-each-ref", "--format=%(refname)", ref]).split("\n").includes(ref);
  }

  return {
    exists,
    lookBranch(branch) {
      const found = exists(branch);
      const rows = JSON.parse(gh([
        "--method", "GET", `repos/${c.repo}/pulls`,
        "-f", "state=all", "-f", `head=${c.repo.split("/")[0]}:${branch}`, "-f", "per_page=100",
        "--jq", "[.[] | {number, state, merged_at, repo: .head.repo.full_name}]",
      ])) as PrRow[];
      return {
        exists: found,
        pr: choosePr(rows, c.repo),
      };
    },
    async head(branch) {
      checkName(branch);
      return git(["rev-parse", "--verify", `refs/heads/${branch}`]);
    },
    // The fork point from `base` (default: origin's default branch): what a review of the branch starts from.
    async mergeBase(branch, base) {
      checkName(branch);
      if (base !== null) checkName(base);
      return git(["merge-base", `refs/remotes/origin/${base ?? c.defaultBranch}`, `refs/heads/${branch}`]);
    },
    // update-ref, not `branch -f`: the job's sandbox worktree has the branch checked out and git refuses to force that.
    async resetBranch(branch, sha) {
      checkName(branch);
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new SafeError("Invalid commit");
      git(["update-ref", `refs/heads/${branch}`, sha]);
    },
    async prepareBranch({ branch, continueFrom }, base) {
      checkName(branch);
      if (base !== undefined) checkName(base);
      git(["branch", "--no-track", "-f", branch, `refs/remotes/origin/${continueFrom ? branch : base ?? c.defaultBranch}`]);
      return git(["rev-parse", "--verify", `refs/heads/${branch}`]);
    },
    async track(branch) {
      checkName(branch);
      git(["branch", "--no-track", "-f", branch, `refs/remotes/origin/${branch}`]);
    },
    // In a worktree of its own, so the main checkout's HEAD and index never move.
    async merge(into, from, message) {
      checkName(into);
      checkName(from);
      const dir = join(c.tempDir, `factory-merge-${randomUUID()}`);
      // LFS files stay pointers: a merge needs no content, and a missing LFS object must not fail it.
      const lfs = { GIT_LFS_SKIP_SMUDGE: "1" };
      git(["worktree", "add", "-q", dir, into], lfs);
      try {
        try {
          git(["-C", dir, "merge", "-q", "--no-ff", "-m", message, from], lfs);
          return true;
        } catch (err) {
          // Only a merge left in progress, a conflict, is an answer; anything else is an error.
          try { git(["-C", dir, "merge", "--abort"], lfs); } catch { throw err; }
          return false;
        }
      } finally {
        git(["worktree", "remove", "--force", dir]);
      }
    },
    // First parent only: the spec branch's own merges. A ticket branch's commits can carry any trailer.
    async trailers(branch) {
      checkName(branch);
      return git(["log", "--first-parent", "--format=%(trailers:key=Factory-Ticket,valueonly)", `refs/heads/${branch}`])
        .split("\n").map((l) => l.trim()).filter(Boolean);
    },
    async contains(branch, ref) {
      checkName(branch);
      checkName(ref);
      try { git(["merge-base", "--is-ancestor", ref, `refs/heads/${branch}`]); return true; } catch (err) {
        if ((err as { status?: number }).status === 1) return false;
        throw err;
      }
    },
    async deleteRemote(branch, token) {
      checkName(branch);
      const { args, env } = pushCommand(c.serverUrl, c.repo, token ?? c.token, branch, true);
      git(args, env);
    },
    async dispatch(payload) {
      gh(["--method", "POST", `repos/${c.repo}/dispatches`], { event_type: "factory-run", client_payload: payload });
    },
    async countCommits(start, branch) {
      return Number(git(["rev-list", "--count", `${start ?? `refs/remotes/origin/${c.defaultBranch}`}..refs/heads/${branch}`]));
    },
    // Also moves origin's tracking ref, as `git push origin` would, so a branch cut from it sees the push.
    async push(branch, token) {
      checkName(branch);
      const { args, env } = pushCommand(c.serverUrl, c.repo, token ?? c.token, branch);
      git(args, env);
      git(["update-ref", `refs/remotes/origin/${branch}`, `refs/heads/${branch}`]);
    },
    // The commits not on origin, as one patch, when any of them touches a workflow file.
    async workflowPatch(branch) {
      checkName(branch);
      const unpushed = [`refs/heads/${branch}`, "--not", "--remotes=origin"];
      if (!git(["log", "--format=%H", ...unpushed, "--", ".github/workflows"])) return null;
      const oldest = git(["rev-list", "--topo-order", "--reverse", ...unpushed]).split("\n")[0];
      return git(["diff", `${oldest}^`, `refs/heads/${branch}`]);
    },
  };
}

export function createPr(c: GitConfig, gh: Gh): PrDeps {
  return {
    async create({ branch, title, body }, token) {
      return gh(["--method", "POST", `repos/${c.repo}/pulls`, "--jq", ".html_url"],
        { title, body, head: branch, base: c.defaultBranch }, token);
    },
    async update(n, { title, body }, token) {
      return gh(["--method", "PATCH", `repos/${c.repo}/pulls/${n}`, "--jq", ".html_url"], { title, body }, token);
    },
  };
}
