// Git and GitHub calls on the target checkout. No shell, a minimal child env, and the
// GitHub token only in the env of the child that needs it.
import { execFileSync } from "node:child_process";
import { sameRepo } from "./conditions.ts";
import type { Pr } from "./outcome.ts";
import type { RunDeps } from "./run.ts";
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

export function pushCommand(serverUrl: string, repo: string, token: string, branch: string) {
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    args: ["push", `${serverUrl}/${repo}.git`, `refs/heads/${branch}:refs/heads/${branch}`],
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

export function createGit(c: GitConfig, gh: Gh): RunDeps["git"] {
  const git = (args: string[], env?: Record<string, string>) =>
    exec("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: c.targetDir, env });

  // `--branch` also expands @{-1}, so the name must come back unchanged.
  function checkName(branch: string) {
    let ok = false;
    try { ok = !branch.startsWith("-") && git(["check-ref-format", "--branch", branch]) === branch; } catch { /* invalid */ }
    if (!ok) throw new SafeError("Invalid branch name");
  }

  return {
    lookBranch(branch) {
      checkName(branch);
      const ref = `refs/remotes/origin/${branch}`;
      const rows = JSON.parse(gh([
        "--method", "GET", `repos/${c.repo}/pulls`,
        "-f", "state=all", "-f", `head=${c.repo.split("/")[0]}:${branch}`, "-f", "per_page=100",
        "--jq", "[.[] | {number, state, merged_at, repo: .head.repo.full_name}]",
      ])) as PrRow[];
      return {
        exists: git(["for-each-ref", "--format=%(refname)", ref]).split("\n").includes(ref),
        pr: choosePr(rows, c.repo),
      };
    },
    async prepareBranch({ branch, continueFrom }) {
      checkName(branch);
      git(["branch", "--no-track", "-f", branch, `refs/remotes/origin/${continueFrom ? branch : c.defaultBranch}`]);
      return git(["rev-parse", "--verify", `refs/heads/${branch}`]);
    },
    async countCommits(start, branch) {
      return Number(git(["rev-list", "--count", `${start ?? `refs/remotes/origin/${c.defaultBranch}`}..refs/heads/${branch}`]));
    },
    async push(branch: string, token?: string) {
      const { args, env } = pushCommand(c.serverUrl, c.repo, token ?? c.token, branch);
      git(args, env);
    },
  };
}

export function createPr(c: GitConfig, gh: Gh): RunDeps["pr"] {
  return {
    async create({ branch, title, body }: { branch: string; title: string; body: string }, token?: string) {
      return gh(["--method", "POST", `repos/${c.repo}/pulls`, "--jq", ".html_url"],
        { title, body, head: branch, base: c.defaultBranch }, token);
    },
    async update(n: number, { title, body }: { title: string; body: string }, token?: string) {
      return gh(["--method", "PATCH", `repos/${c.repo}/pulls/${n}`, "--jq", ".html_url"], { title, body }, token);
    },
  };
}
