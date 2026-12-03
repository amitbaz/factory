// The fixed text the factory writes for a spec: merge commits and its own Linear comments.
import type { Ticket } from "../../linear.ts";

// The trailer is how the merged set is read back from the spec branch.
export const mergeMessage = (t: { id: string; identifier: string; title: string }) =>
  `Merge ${t.identifier}: ${t.title}\n\nFactory-Ticket: ${t.id}`;

const KINDS = ["built", "question", "human", "wontfix", "failed", "not merged"] as const;
export type OutcomeKind = typeof KINDS[number];

const head = (kind: string) => `**Factory: ${kind}**\n\n`;

export const outcomeComment = (kind: OutcomeKind, text: string) => `${head(kind)}${text}`;

export function latestOutcome(comments: Ticket["comments"], appUserId: string): { kind: OutcomeKind; text: string } | null {
  for (const c of comments.toReversed()) {
    if (c.authorId !== appUserId) continue;
    const kind = KINDS.find((k) => c.body.startsWith(head(k)));
    if (kind) return { kind, text: c.body.slice(head(kind).length) };
  }
  return null;
}

export const notesComment = (text: string) => `${head("wave notes")}${text}`;

export const notesText = (body: string) => body.startsWith(head("wave notes")) ? body.slice(head("wave notes").length) : null;
