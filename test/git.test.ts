import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { botIdentity, choosePr, createGit, pushCommand } from "../src/git.ts";
import { muted } from "../src/mute.ts";
import { mergeMessage } from "../src/lines/ship-spec/text.ts";

const pr = (number: number, state: "open" | "closed", merged_at: string | null = null, repo: string | null = "acme/app") =>
  ({ number, state, merged_at, repo });

test("choosePr: an open PR wins over a newer closed one", () =>
  assert.deepEqual(choosePr([pr(9, "closed"), pr(5, "open")], "acme/app"), { number: 5, state: "OPEN" }));
test("choosePr: otherwise the newest, merged or closed", () => {
  assert.deepEqual(choosePr([pr(5, "closed"), pr(9, "closed", "2026-12-01T00:00:00Z")], "acme/app"), { number: 9, state: "MERGED" });
  assert.deepEqual(choosePr([pr(9, "closed"), pr(5, "closed", "2026-12-01T00:00:00Z")], "acme/app"), { number: 9, state: "CLOSED" });
});
test("choosePr: forks and deleted forks do not count; case does not matter", () => {
  assert.equal(choosePr([pr(1, "open", null, "other/app"), pr(2, "open", null, null)], "acme/app"), null);
  assert.deepEqual(choosePr([pr(1, "open", null, "Acme/App")], "acme/app"), { number: 1, state: "OPEN" });
});

test("botIdentity: the App's bot name and no-reply address", () =>
  assert.deepEqual(botIdentity("factory-amy", 123456), {
    name: "factory-amy[bot]", email: "123456+factory-amy[bot]@users.noreply.github.com",
  }));

test("pushCommand: the token is in the env only, never in argv", () => {
  const { args, env } = pushCommand("https://github.com", "acme/app", "tok-secret", "amy/abc-1");
  assert.deepEqual(args, ["push", "https://github.com/acme/app.git", "refs/heads/amy/abc-1:refs/heads/amy/abc-1"]);
  const basic = Buffer.from("x-access-token:tok-secret").toString("base64");
  assert.deepEqual(env, {
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  });
});

test("git: prepares, continues, counts and rejects bad branch names, with hooks off", async () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-git-"));
  try {
    const sh = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
    sh("init", "-q", "-b", "main");
    sh("commit", "-q", "--allow-empty", "-m", "1");
    const main = sh("rev-parse", "HEAD");
    sh("update-ref", "refs/remotes/origin/main", main);
    sh("commit", "-q", "--allow-empty", "-m", "2");
    const ahead = sh("rev-parse", "HEAD");
    sh("update-ref", "refs/remotes/origin/amy/abc-1", ahead);
    sh("checkout", "-q", "-b", "other");
    sh("checkout", "-q", "main"); // so @{-1} resolves
    const git = createGit({ targetDir: dir, tempDir: dir, repo: "acme/app", serverUrl: "https://github.com", defaultBranch: "main", token: "t" }, () => "[]");

    assert.deepEqual(git.lookBranch("amy/abc-1"), { exists: true, pr: null });
    assert.deepEqual(git.lookBranch("amy/abc"), { exists: false, pr: null });
    assert.equal(await git.prepareBranch({ branch: "amy/abc-2", continueFrom: false, openPr: null }), main);
    assert.equal(await git.prepareBranch({ branch: "amy/abc-1", continueFrom: true, openPr: null }), ahead);
    assert.equal(await git.head("amy/abc-1"), ahead);
    assert.equal(git.exists("amy/abc-1"), true);
    assert.equal(git.exists("amy/abc"), false);
    assert.throws(() => git.exists("a b"), { name: "SafeError" });
    assert.equal(await git.countCommits(main, "amy/abc-1"), 1);
    assert.equal(await git.countCommits(ahead, "amy/abc-1"), 0);
    assert.equal(await git.countCommits(null, "amy/abc-1"), 1); // null: from origin's default branch
    assert.equal(await git.countCommits(null, "amy/abc-2"), 0);
    for (const bad of ["-x", "a..b", "a b", "@{-1}", ""])
      assert.throws(() => git.lookBranch(bad), { name: "SafeError" });
    // The current branch is never overwritten.
    await assert.rejects(async () => git.prepareBranch({ branch: "main", continueFrom: false, openPr: null }));
  } finally { rmSync(dir, { recursive: true }); }
});

test("git: prepareBranch from a base, merge, first-parent trailers, contains and track", async () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-git-"));
  try {
    const sh = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString().trim();
    sh("init", "-q", "-b", "main");
    sh("config", "user.name", "t");
    sh("config", "user.email", "t@t");
    const commit = (file: string, text: string) => {
      writeFileSync(join(dir, file), text);
      sh("add", file);
      sh("commit", "-q", "-m", file);
      return sh("rev-parse", "HEAD");
    };
    const main = commit("a", "1\n");
    sh("update-ref", "refs/remotes/origin/main", main);
    sh("checkout", "-q", "-b", "spec");
    const spec = commit("b", "1\n");
    sh("update-ref", "refs/remotes/origin/spec", spec);
    sh("checkout", "-q", "main");
    const git = createGit({ targetDir: dir, tempDir: dir, repo: "acme/app", serverUrl: "https://github.com", defaultBranch: "main", token: "t" }, () => "[]");

    // A new ticket branch starts at the spec branch.
    assert.equal(await git.prepareBranch({ branch: "t", continueFrom: false, openPr: null }, "spec"), spec);
    sh("checkout", "-q", "t");
    commit("c", "1\n");
    // A ticket branch's own commit can carry any trailer; only the spec branch's own merges count.
    sh("commit", "-q", "--allow-empty", "-m", "c2\n\nFactory-Ticket: u-9");
    const ticketTip = sh("rev-parse", "HEAD");
    sh("checkout", "-q", "main");
    assert.equal(await git.contains("spec", ticketTip), false);
    assert.equal(await git.merge("spec", "t", mergeMessage({ id: "u-1", identifier: "ENG-2", title: "Add it" })), true);
    assert.deepEqual(await git.trailers("spec"), ["u-1"]);
    assert.equal(await git.contains("spec", ticketTip), true);
    assert.equal(sh("rev-parse", "HEAD"), main); // the main checkout never moves

    // A conflicting merge returns false, leaves `into` as it was and no worktree behind.
    sh("checkout", "-q", "-b", "x", spec);
    commit("b", "x\n");
    sh("checkout", "-q", "main");
    sh("branch", "y", spec);
    sh("checkout", "-q", "y");
    commit("b", "y\n");
    sh("checkout", "-q", "main");
    const before = sh("rev-parse", "refs/heads/y");
    assert.equal(await git.merge("y", "x", "m"), false);
    assert.equal(sh("rev-parse", "refs/heads/y"), before);
    assert.equal(sh("worktree", "list").split("\n").length, 1);
    assert.equal(sh("status", "--porcelain"), "");

    await git.track("spec");
    assert.equal(sh("rev-parse", "refs/heads/spec"), spec);
  } finally { rmSync(dir, { recursive: true }); }
});

test("git: mergeBase finds the fork point; resetBranch moves a branch checked out in another worktree", async () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-git-"));
  const wt = mkdtempSync(join(tmpdir(), "factory-git-wt-"));
  try {
    const sh = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
    sh("init", "-q", "-b", "main");
    sh("commit", "-q", "--allow-empty", "-m", "1");
    const fork = sh("rev-parse", "HEAD");
    sh("update-ref", "refs/remotes/origin/main", fork);
    sh("commit", "-q", "--allow-empty", "-m", "main moves on");
    sh("branch", "t", fork);
    sh("update-ref", "refs/remotes/origin/spec", fork);
    // The branch is checked out in a worktree of its own, as in the sandbox.
    rmSync(wt, { recursive: true });
    sh("worktree", "add", "-q", wt, "t");
    const inWt = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: wt, stdio: "pipe" }).toString().trim();
    inWt("commit", "-q", "--allow-empty", "-m", "2");
    inWt("commit", "-q", "--allow-empty", "-m", "3");
    const git = createGit({ targetDir: dir, tempDir: dir, repo: "acme/app", serverUrl: "https://github.com", defaultBranch: "main", token: "t" }, () => "[]");

    assert.equal(await git.mergeBase("t", null), fork);
    assert.equal(await git.mergeBase("t", "spec"), fork);
    await assert.rejects(git.mergeBase("-x", null), { name: "SafeError" });
    await assert.rejects(git.mergeBase("t", "a b"), { name: "SafeError" });

    await git.resetBranch("t", fork);
    assert.equal(sh("rev-parse", "refs/heads/t"), fork);
    await assert.rejects(git.resetBranch("t", "HEAD"), { name: "SafeError" });
    await assert.rejects(git.resetBranch("a b", fork), { name: "SafeError" });
    assert.equal(sh("rev-parse", "refs/heads/t"), fork);
  } finally { rmSync(dir, { recursive: true }); rmSync(wt, { recursive: true, force: true }); }
});

test("git: push moves origin's tracking ref too", async () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-git-"));
  try {
    const sh = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
    execFileSync("git", ["init", "-q", "--bare", join(dir, "remote", "acme", "app.git")], { stdio: "pipe" });
    sh("init", "-q", "-b", "main");
    sh("commit", "-q", "--allow-empty", "-m", "1");
    sh("branch", "amy/abc-1");
    const git = createGit({ targetDir: dir, tempDir: dir, repo: "acme/app", serverUrl: `file://${join(dir, "remote")}`, defaultBranch: "main", token: "t" }, () => "[]");
    await git.push("amy/abc-1");
    assert.equal(sh("rev-parse", "refs/remotes/origin/amy/abc-1"), sh("rev-parse", "refs/heads/amy/abc-1"));
    assert.equal(execFileSync("git", ["rev-parse", "refs/heads/amy/abc-1"], { cwd: join(dir, "remote", "acme", "app.git") }).toString().trim(),
      sh("rev-parse", "refs/heads/amy/abc-1"));
  } finally { rmSync(dir, { recursive: true }); }
});

test("git: workflowPatch is the unpushed work as one patch, only when it touches .github/workflows", async () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-git-"));
  try {
    const sh = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
    sh("init", "-q", "-b", "main");
    sh("commit", "-q", "--allow-empty", "-m", "1");
    sh("update-ref", "refs/remotes/origin/main", "HEAD");
    sh("checkout", "-q", "-b", "amy/abc-1");
    writeFileSync(join(dir, "a.txt"), "code\n");
    sh("add", "a.txt");
    sh("commit", "-q", "-m", "code");
    const git = createGit({ targetDir: dir, tempDir: dir, repo: "acme/app", serverUrl: "https://github.com", defaultBranch: "main", token: "t" }, () => "[]");
    assert.equal(await git.workflowPatch("amy/abc-1"), null);

    sh("update-ref", "refs/remotes/origin/amy/abc-1", "HEAD"); // pushed; the next commits are not
    execFileSync("mkdir", ["-p", join(dir, ".github", "workflows")]);
    writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "on: push\n");
    sh("add", ".");
    sh("commit", "-q", "-m", "ci");
    writeFileSync(join(dir, "b.txt"), "more\n");
    sh("add", ".");
    sh("commit", "-q", "-m", "more");
    const patch = (await git.workflowPatch("amy/abc-1"))!;
    assert.match(patch, /\+\+\+ b\/\.github\/workflows\/ci\.yml/);
    assert.match(patch, /\+\+\+ b\/b\.txt/);
    assert.doesNotMatch(patch, /a\.txt/);
  } finally { rmSync(dir, { recursive: true }); }
});

test("git: deleteRemote pushes an empty source with the push's auth; dispatch posts through gh", async () => {
  const del = pushCommand("https://github.com", "acme/app", "tok", "b", true);
  assert.deepEqual(del.args, ["push", "https://github.com/acme/app.git", ":refs/heads/b"]);
  assert.equal(del.env.GIT_CONFIG_VALUE_0, pushCommand("https://github.com", "acme/app", "tok", "b").env.GIT_CONFIG_VALUE_0);
  const seen: unknown[] = [];
  const git = createGit({ targetDir: ".", tempDir: ".", repo: "acme/app", serverUrl: "https://github.com", defaultBranch: "main", token: "t" },
    (args, input) => { seen.push(args, input); return ""; });
  const p = { issueId: "i", issueIdentifier: "A-1", sessionId: "s", requestedAt: "2026-12-01T10:00:00.000Z" };
  await git.dispatch(p);
  assert.deepEqual(seen, [["--method", "POST", "repos/acme/app/dispatches"], { event_type: "factory-run", client_payload: p }]);
});

test("muted: nothing is written while it runs, and writing is restored after a rejection", async () => {
  const { stdout, stderr } = process;
  const before = [stdout.write, stderr.write];
  let seen = "";
  const spy = ((s: string) => { seen += s; return true; }) as typeof stdout.write;
  stdout.write = spy; stderr.write = spy;
  try {
    await assert.rejects(muted(async () => { console.log("branch"); console.error("branch"); throw new Error("x"); }));
    assert.equal(seen, "");
    assert.equal(stdout.write, spy);
    assert.equal(stderr.write, spy);
  } finally { [stdout.write, stderr.write] = before; }
});
