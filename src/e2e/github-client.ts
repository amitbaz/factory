// GitHub through the gh CLI: argument arrays, no shell, a minimal env, and the token in env only.
import { execFile } from "node:child_process";
import type { E2eGitHub, WorkflowRun } from "./clients.ts";
import { LOCK_BRANCH } from "./hold.ts";

export class GhFailed extends Error {
  override name = "GhFailed";
  constructor(what: string, readonly status: number | null) {
    super(`${what} failed${status ? `: HTTP ${status}` : ""}`);
  }
}

type RunRow = { id: number; html_url: string; event: string; status: string; conclusion: string | null };
const toRun = (r: RunRow): WorkflowRun => ({ id: r.id, url: r.html_url, event: r.event, status: r.status, conclusion: r.conclusion });

export function createE2eGitHub(token: string, o: { sleep(ms: number): Promise<void> }): E2eGitHub {
  function gh(args: string[], what: string, input?: object): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = execFile("gh", args, {
        env: { PATH: process.env.PATH, HOME: process.env.HOME, GH_TOKEN: token, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_NO_UPDATE_NOTIFIER: "1" },
        maxBuffer: 64 * 1024 * 1024,
        timeout: 120_000,
      }, (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const status = /HTTP (\d{3})/.exec(String(stderr))?.[1];
        reject(new GhFailed(what, status ? Number(status) : null));
      });
      child.stdin?.end(input ? JSON.stringify(input) : "");
    });
  }
  const api = async <T>(method: string, path: string, input?: object): Promise<T> => {
    const out = await gh(["api", "--method", method, path, ...(input ? ["--input", "-"] : [])], `${method} ${path}`, input);
    return (out.trim() ? JSON.parse(out) : null) as T;
  };
  // A missing thing is not a failure when the point is that it is gone.
  const gone = async (p: Promise<unknown>, ok: number[]) => {
    try { await p; } catch (err) { if (!(err instanceof GhFailed && err.status !== null && ok.includes(err.status))) throw err; }
  };

  return {
    async readFile(repo, path) {
      try {
        const f = await api<{ content: string; sha: string }>("GET", `repos/${repo}/contents/${path}`);
        return { content: Buffer.from(f.content, "base64").toString("utf8"), sha: f.sha };
      } catch (err) {
        if (err instanceof GhFailed && err.status === 404) return null;
        throw err;
      }
    },
    async writeFile(repo, path, content, sha, message) {
      await api("PUT", `repos/${repo}/contents/${path}`, { message, sha, content: Buffer.from(content).toString("base64") });
    },
    // The lock is a branch on a parentless commit whose message carries the note and whose date is its age.
    async createLock(repo, note) {
      const { default_branch } = await api<{ default_branch: string }>("GET", `repos/${repo}`);
      const head = await api<{ object: { sha: string } }>("GET", `repos/${repo}/git/ref/heads/${default_branch}`);
      const { tree } = await api<{ tree: { sha: string } }>("GET", `repos/${repo}/git/commits/${head.object.sha}`);
      const commit = await api<{ sha: string }>("POST", `repos/${repo}/git/commits`,
        { message: `e2e suite lock\n\n${note}`, tree: tree.sha, parents: [] });
      try {
        await api("POST", `repos/${repo}/git/refs`, { ref: `refs/heads/${LOCK_BRANCH}`, sha: commit.sha });
        return true;
      } catch (err) {
        if (err instanceof GhFailed && err.status === 422) return false;
        throw err;
      }
    },
    async readLock(repo) {
      let sha: string;
      try {
        sha = (await api<{ object: { sha: string } }>("GET", `repos/${repo}/git/ref/heads/${LOCK_BRANCH}`)).object.sha;
      } catch (err) {
        if (err instanceof GhFailed && err.status === 404) return null;
        throw err;
      }
      const c = await api<{ message: string; committer: { date: string } }>("GET", `repos/${repo}/git/commits/${sha}`);
      return { note: c.message.split("\n").slice(2).join(" ").trim(), createdAt: Date.parse(c.committer.date) };
    },
    deleteLock: (repo) => gone(api("DELETE", `repos/${repo}/git/refs/heads/${LOCK_BRANCH}`), [404, 422]),
    async dispatchRuns(repo) {
      const r = await api<{ workflow_runs: RunRow[] }>("GET", `repos/${repo}/actions/runs?event=repository_dispatch&per_page=20`);
      return r.workflow_runs.map(toRun);
    },
    run: async (repo, id) => toRun(await api<RunRow>("GET", `repos/${repo}/actions/runs/${id}`)),
    cancelRun: (repo, id) => gone(api("POST", `repos/${repo}/actions/runs/${id}/cancel`), [409]),
    // Logs can lag the run's end by a few seconds.
    async runLog(repo, id) {
      for (let attempt = 1; ; attempt++) {
        try {
          return await gh(["run", "view", String(id), "--repo", repo, "--log"], `downloading the log of run ${id}`);
        } catch (err) {
          if (attempt >= 5) throw err;
          await o.sleep(10_000);
        }
      }
    },
    async openPrs(repo) {
      const rows = await api<{ number: number; html_url: string; head: { ref: string; sha: string }; user: { login: string } }[]>(
        "GET", `repos/${repo}/pulls?state=open&per_page=100`);
      return rows.map((p) => ({ number: p.number, url: p.html_url, headRef: p.head.ref, headSha: p.head.sha, author: p.user.login }));
    },
    async closePr(repo, number) {
      await api("PATCH", `repos/${repo}/pulls/${number}`, { state: "closed" });
    },
    deleteBranch: (repo, branch) => gone(api("DELETE", `repos/${repo}/git/refs/heads/${branch}`), [404, 422]),
    async branches(repo, prefix) {
      const refs = await api<{ ref: string }[]>("GET", `repos/${repo}/git/matching-refs/heads/${prefix}`);
      return refs.map((r) => r.ref.replace(/^refs\/heads\//, ""));
    },
    async runsForSha(repo, sha) {
      const r = await api<{ workflow_runs: RunRow[] }>("GET", `repos/${repo}/actions/runs?head_sha=${sha}&per_page=50`);
      return r.workflow_runs.map(toRun);
    },
  };
}
