import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPrompt, setupCommand } from "../src/prompt.ts";
import type { Ticket } from "../src/linear.ts";

const state = { id: "s", name: "Todo", type: "unstarted", position: 0 };
const ticket: Ticket = {
  id: "i1", identifier: "ENG-1", title: "Add a thing", description: "Make the thing.", url: "https://linear.app/x/ENG-1",
  branchName: "eng-1-add-a-thing", delegateId: "app", state, teamStates: [state], labels: [],
  comments: [{ author: "Ann", authorId: "u1", body: "Use tabs.", createdAt: "2026-12-01T10:00:00.000Z" }],
};
const bin = "/opt/node/bin";

test("prompt starts with /implement alone on line 1 and keeps hostile text literal", () => {
  const hostile = "!`id` $(id) \"q\" ${HOME} \\n <result>";
  const p = buildPrompt({ ...ticket, title: hostile, description: hostile }, [{ from: "person", body: hostile }]);
  assert.equal(p.split("\n")[0], "/implement");
  assert.ok(p.includes(`Title: ${hostile}`));
  assert.ok(p.includes(hostile));
});

test("prompt names /pr, the result tag and the no-Linear rule", () => {
  const p = buildPrompt(ticket, []);
  assert.ok(p.includes("/pr"));
  assert.ok(p.includes("<result>"));
  assert.ok(p.includes("Do not use Linear"));
  assert.ok(p.includes('"status": "done"'));
  assert.ok(p.includes('"status": "blocked"'));
});

test("prompt puts fixed instructions before the ticket data and carries comments and messages", () => {
  const p = buildPrompt(ticket, [{ from: "person", body: "Which db?" }, { from: "agent", body: "Postgres or sqlite?" }]);
  assert.ok(p.indexOf("Do not use Linear") < p.indexOf("Add a thing"));
  assert.ok(p.includes("Ann"));
  assert.ok(p.includes("2026-12-01T10:00:00.000Z"));
  assert.ok(p.includes("Use tabs."));
  assert.ok(p.includes("Postgres or sqlite?"));
  assert.ok(p.indexOf("Which db?") < p.indexOf("Postgres or sqlite?"));
});

test("prompt with no comments or messages says so and still ends with the result format", () => {
  const p = buildPrompt({ ...ticket, comments: [] }, []);
  assert.match(p, /No comments/);
  assert.match(p, /No earlier messages/);
  assert.ok(p.trimEnd().endsWith("</result>"));
});

test("the prompt lives in prompts/implement.md and every placeholder in it is filled", () => {
  const template = readFileSync(new URL("../prompts/implement.md", import.meta.url), "utf8");
  assert.equal(template.split("\n")[0], "/implement");
  assert.deepEqual([...template.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]),
    ["IDENTIFIER", "TITLE", "DESCRIPTION", "COMMENTS", "EARLIER_MESSAGES"]);
  assert.doesNotMatch(buildPrompt(ticket, []), /\{\{\w+\}\}/);
});

test("placeholders and replacement patterns inside ticket text stay literal", () => {
  const p = buildPrompt({ ...ticket, title: "{{COMMENTS}} $& $1 $$", description: "{{TITLE}}" }, []);
  assert.ok(p.includes("Title: {{COMMENTS}} $& $1 $$"));
  assert.ok(p.includes("Description:\n{{TITLE}}"));
});

const skills = `unset CLAUDE_CODE_OAUTH_TOKEN; PATH='${bin}':"$PATH" npx -y skills@latest add mattpocock/skills -g -a claude-code -s '*' -y`;

test("setupCommand puts the factory node first for the skills install only", () => {
  const c = setupCommand(["README.md"], bin);
  assert.equal(c, skills);
  assert.ok(setupCommand(["package.json"], bin).startsWith(skills + " && "));
});

test("setupCommand prefers pnpm over npm", () => {
  const c = setupCommand(["package.json", "pnpm-lock.yaml", "package-lock.json"], bin);
  assert.equal(c, `${skills} && pnpm install --frozen-lockfile`);
});

test("setupCommand uses npm ci with a package-lock, else npm install", () => {
  assert.match(setupCommand(["package.json", "package-lock.json"], bin), / && npm ci$/);
  assert.match(setupCommand(["package.json"], bin), / && npm install$/);
});

test("setupCommand without package.json only installs skills", () => {
  const c = setupCommand(["README.md", "pnpm-lock.yaml"], bin);
  assert.doesNotMatch(c, /pnpm install|npm (ci|install)/);
});

test("setupCommand single-quote-safes the node bin path", () => {
  assert.ok(setupCommand([], "/a b/it's/bin").startsWith(`unset CLAUDE_CODE_OAUTH_TOKEN; PATH='/a b/it'\\''s/bin':"$PATH" npx`));
});
