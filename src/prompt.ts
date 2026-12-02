import { readFileSync } from "node:fs";
import type { Ticket } from "./linear.ts";
import { latestBrief } from "./triage.ts";

const sh = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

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
const templates = { implement: read("implement"), triage: read("triage") };

// Ticket text goes in verbatim, never escaped or altered.
export function buildPrompt(
  kind: "implement" | "triage", ticket: Ticket, messages: { from: "person" | "agent"; body: string }[], appUserId: string,
): string {
  const comments = ticket.comments.length
    ? ticket.comments.map((c) => `--- ${c.author}, ${c.createdAt}\n${c.body}`).join("\n\n")
    : "No comments.";
  const earlier = messages.length
    ? messages.map((m) => `--- ${m.from === "person" ? "Person" : "Agent"}\n${m.body}`).join("\n\n")
    : "No earlier messages.";
  const brief = latestBrief(ticket.comments, appUserId);
  const values: Record<string, string> = {
    IDENTIFIER: ticket.identifier, TITLE: ticket.title, DESCRIPTION: ticket.description,
    BRIEF: brief ? `--- ${brief.createdAt}\n${brief.body}` : "No agent brief.", COMMENTS: comments, EARLIER_MESSAGES: earlier,
  };
  // One pass with a function, so placeholders or $-patterns inside ticket text stay literal.
  return templates[kind].replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]);
}
