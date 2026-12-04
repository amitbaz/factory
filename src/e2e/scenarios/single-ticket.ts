// A small, clear ticket with no earlier brief: triage finds it ready and the same job builds it.
// One sandbox (one install), both stations, Result: done, one PR by the App with CI that ran unapproved.
import { pickStates } from "../../linear.ts";
import { latestBrief } from "../../stations/triage.ts";
import { assertLog } from "../log-checks.ts";
import type { Scenario, ScenarioContext } from "../suite.ts";

const START_TIMEOUT_MS = 5 * 60_000;
const CI_PASSED = ["success", "skipped", "neutral"];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The run pushes to the ticket's branch, or to `<branch>-N` when an earlier PR on it was closed.
export const onTicketBranch = (ref: string, base: string): boolean => new RegExp(`^${escape(base)}(?:-\\d+)?$`).test(ref);

// The ticket's PRs are closed and its branches deleted, whether or not the scenario got that far.
async function closeTicketPrs(ctx: ScenarioContext, base: string) {
  const repo = ctx.config.targetRepo;
  const branches = new Set([base]);
  for (const pr of await ctx.github.openPrs(repo)) {
    if (!onTicketBranch(pr.headRef, base)) continue;
    await ctx.github.closePr(repo, pr.number);
    branches.add(pr.headRef);
  }
  for (const b of branches) await ctx.github.deleteBranch(repo, b);
}

export const singleTicket: Scenario = {
  name: "single-ticket",
  async run(ctx) {
    const { config, ids, linear, github } = ctx;
    const repo = config.targetRepo;
    const nonce = crypto.randomUUID().slice(0, 8);
    const title = `E2E check ${nonce}: add a marker file`;
    const description = [
      `Add a new file \`e2e-checks/${nonce}.txt\` at the root of the repository, containing the single line \`ok\`.`,
      "",
      "Change nothing else in the repository. No tests or documentation are needed for this change.",
    ].join("\n");
    ctx.ticketText(title, description);

    const earlier = new Set((await github.dispatchRuns(repo)).map((r) => r.id));
    const issue = await linear.createIssue({ teamId: ids.teamId, title, description, labelIds: [ids.markerLabelId, ids.repoLabelId] });
    ctx.trackCleanup(() => linear.deleteIssue(issue.id));
    ctx.trackCleanup(() => closeTicketPrs(ctx, issue.branchName));
    ctx.log(`created ${issue.identifier}: ${issue.url}`);

    await linear.delegate(issue.id, ids.foremanId);
    const started = await ctx.waitFor("the run to start",
      async () => (await github.dispatchRuns(repo)).find((r) => !earlier.has(r.id)), START_TIMEOUT_MS);
    ctx.recordRun(started);
    ctx.trackCleanup(async () => {
      if ((await github.run(repo, started.id)).status !== "completed") await github.cancelRun(repo, started.id);
    });
    ctx.log(`run started: ${started.url}`);
    const run = await ctx.waitFor("the run to finish", async () => {
      const r = await github.run(repo, started.id);
      return r.status === "completed" ? r : undefined;
    }, config.runTimeoutMs);

    // Every check runs, so one failure does not hide the others.
    const problems: string[] = [];
    if (run.conclusion !== "success") problems.push(`run concluded ${run.conclusion ?? "without a conclusion"}`);

    const ticket = await linear.ticket(issue.id);
    if (pickStates(ticket.teamStates).inReview?.id !== ticket.state.id) problems.push(`ticket is in ${ticket.state.name}, not In Review`);
    if (!latestBrief(ticket.comments, ids.foremanId)) problems.push("no Agent Brief comment by the Foreman");

    const prs = (await github.openPrs(repo)).filter((p) => onTicketBranch(p.headRef, issue.branchName));
    if (prs.length !== 1) problems.push(`expected one open PR for the ticket, found ${prs.length}`);
    const pr = prs[0];
    if (pr) {
      ctx.recordPr(pr.url);
      if (pr.author !== config.appBot) problems.push(`PR author is ${pr.author}, not ${config.appBot}`);
      const ci = await ctx.waitFor("the PR's CI to finish", async () => {
        const runs = (await github.runsForSha(repo, pr.headSha)).filter((r) => r.event !== "repository_dispatch");
        return runs.length > 0 && runs.every((r) => r.status === "completed") ? runs : undefined;
      }, config.ciTimeoutMs);
      if (ci.some((r) => r.conclusion === "action_required")) problems.push("the PR's CI waited for approval");
      const bad = ci.filter((r) => !CI_PASSED.includes(r.conclusion ?? "")).map((r) => `${r.url} (${r.conclusion})`);
      if (bad.length > 0) problems.push(`CI did not pass: ${bad.join(", ")}`);
    }

    try {
      assertLog((await ctx.runLog()).split("\n"), { installs: 1, stations: ["triage", "implement"], result: "done" });
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }

    if (problems.length > 0) throw new Error(problems.join("; "));
  },
};
