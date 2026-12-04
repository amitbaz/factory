import { readFileSync } from "node:fs";
import type { Ticket } from "./linear.ts";
import { SafeError } from "./safe-error.ts";
import { latestBrief, latestProposalOrBrief } from "./stations/triage.ts";

// One shell word, single-quoted.
export const sh = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

// Skills need a newer Node than the target repo may pin, so only that step gets
// the factory's Node first on PATH; the package install uses the job's PATH.
export function setupCommand(rootFiles: string[], factoryNodeBin: string): string {
  // Neither install needs the Claude token; the agent is started separately and still gets it.
  const skills = `unset CLAUDE_CODE_OAUTH_TOKEN; PATH=${sh(factoryNodeBin)}:"$PATH" npx -y skills@latest add mattpocock/skills -g -a claude-code -s '*' -y`;
  const has = (f: string) => rootFiles.includes(f);
  if (!has("package.json")) return skills;
  const install = has("pnpm-lock.yaml") ? "pnpm install --frozen-lockfile" : has("package-lock.json") ? "npm ci" : "npm install";
  return `${skills} && ${install}`;
}

// Read here and passed inline. Never use sandcastle's promptFile: it runs !`commands` found
// in the prompt, and ticket text is untrusted.
const read = (name: string) => readFileSync(new URL(`../prompts/${name}.md`, import.meta.url), "utf8");
const templates = { implement: read("implement"), triage: read("triage"), plan: read("plan"), merge: read("merge") };
const PERSONA = read("persona");

// One pass with a function, so placeholders or $-patterns inside ticket text stay literal.
const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]);

const describe = (t: { identifier: string; title: string; description: string }) =>
  `Identifier: ${t.identifier}\nTitle: ${t.title}\n\nDescription:\n${t.description}`;

// What a spec's ticket gets beyond the ticket itself.
export type PromptExtra = {
  spec?: { identifier: string; title: string; description: string }; notes?: string; mergeFirst?: string;
};

// Ticket text goes in verbatim, never escaped or altered.
export function buildPrompt(
  kind: "implement" | "triage", ticket: Ticket, messages: { from: "person" | "agent"; body: string }[], appUserId: string,
  extra: PromptExtra = {},
): string {
  const comments = ticket.comments.length
    ? ticket.comments.map((c) => `--- ${c.author}${c.authorUrl ? ` (${c.authorUrl})` : ""}, ${c.createdAt}\n${c.body}`).join("\n\n")
    : "No comments.";
  const earlier = messages.length
    ? messages.map((m) => `--- ${m.from === "person" ? "Person" : "Agent"}\n${m.body}`).join("\n\n")
    : "No earlier messages.";
  const brief = kind === "triage" ? latestProposalOrBrief(ticket.comments, appUserId) : latestBrief(ticket.comments, appUserId);
  const values: Record<string, string> = {
    IDENTIFIER: ticket.identifier, URL: ticket.url, TITLE: ticket.title, DESCRIPTION: ticket.description,
    BRIEF: brief ? `--- ${brief.createdAt}\n${brief.body}` : "No agent brief.", COMMENTS: comments, EARLIER_MESSAGES: earlier,
    SPEC: extra.spec ? describe(extra.spec) : "No spec.",
    WAVE_NOTES: extra.notes ?? "No wave notes.",
    MERGE_FIRST: extra.mergeFirst ? `Merge this branch first: ${extra.mergeFirst}` : "Nothing.", PERSONA,
  };
  return fill(templates[kind], values);
}

export function buildPlanPrompt(spec: Ticket, wave: { ticket: Ticket; triaged: boolean }[], appUserId: string): string {
  const tickets = wave.map(({ ticket: t, triaged }) => {
    const brief = latestBrief(t.comments, appUserId);
    return `--- ${t.identifier}${triaged ? "" : " (not triaged yet)"}\nTitle: ${t.title}\n\nDescription:\n${t.description}\n\nAgent brief:\n${brief?.body ?? "No agent brief."}`;
  }).join("\n\n");
  return fill(templates.plan, { SPEC: describe(spec), TICKETS: tickets, PERSONA });
}

const SAFE = {
  identifier: /^[A-Za-z0-9]+-\d+$/,
  id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  branch: /^[A-Za-z0-9][A-Za-z0-9._\/-]*$/, // never a leading -: git would read an option
};

// A ticket's branch, or (without identifier and id) another branch such as the default one.
export type MergeItem = { branch: string } & ({ identifier: string; id: string } | { identifier?: undefined; id?: undefined });

// The agent types these commands into a shell, so they carry only shell-safe tokens: no ticket title.
export function buildMergePrompt(items: MergeItem[], into: string): string {
  const safe = SAFE.branch.test(into) && items.every((i) => SAFE.branch.test(i.branch) &&
    (i.identifier === undefined && i.id === undefined || SAFE.identifier.test(i.identifier ?? "") && SAFE.id.test(i.id ?? "")));
  if (!safe) throw new SafeError("Unsafe merge item");
  const list = items.map((i, n) => `${n + 1}. git merge --no-ff ${i.id === undefined
    ? `-m "Merge ${i.branch}"` : `-m "Merge ${i.identifier}" -m "Factory-Ticket: ${i.id}"`} ${i.branch}`).join("\n");
  return fill(templates.merge, { INTO: into, ITEMS: list, PERSONA });
}
