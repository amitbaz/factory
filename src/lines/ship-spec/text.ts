// The fixed text the factory writes for a spec: merge commits and its own Linear comments.
import type { Ticket } from "../../linear.ts";

// The trailer is how the merged set is read back from the spec branch.
export const mergeMessage = (t: { id: string; identifier: string; title: string }) =>
  `Merge ${t.identifier}: ${t.title}\n\nFactory-Ticket: ${t.id}`;

const KINDS = ["built", "question", "human", "wontfix", "failed", "not merged"] as const;
export type OutcomeKind = typeof KINDS[number];

export const LABELS: Record<OutcomeKind | "wave notes", string> = {
  built: "Built", question: "Question", human: "Needs a person", wontfix: "Won't do",
  failed: "Failed", "not merged": "Not merged", "wave notes": "Wave notes",
};

const head = (kind: OutcomeKind | "wave notes") => `*${LABELS[kind]}*\n\n`;
// What comments looked like before the restyle. Tickets already in flight carry them, so they are matched forever and never written.
const oldHead = (kind: OutcomeKind | "wave notes") => `**Factory: ${kind}**\n\n`;
const matched = (body: string, kind: OutcomeKind | "wave notes") =>
  [head(kind), oldHead(kind)].find((h) => body.startsWith(h));

export const outcomeComment = (kind: OutcomeKind, text: string) => `${head(kind)}${text}`;

export function latestOutcome(comments: Ticket["comments"], appUserId: string): { kind: OutcomeKind; text: string } | null {
  for (const c of comments.toReversed()) {
    if (c.authorId !== appUserId) continue;
    for (const kind of KINDS) {
      const h = matched(c.body, kind);
      if (h) return { kind, text: c.body.slice(h.length) };
    }
  }
  return null;
}

export const notesComment = (text: string) => `${head("wave notes")}${text}`;

export const notesText = (body: string) => {
  const h = matched(body, "wave notes");
  return h ? body.slice(h.length) : null;
};

// A built comment's review and checks follow its summary under this mark, for the spec's PR to read back.
export const RECORD_MARK = "\n\n*Review and checks*\n\n";
export const withRecord = (summary: string, record: string) => `${summary}${RECORD_MARK}${record}`;
// The last mark is the one the code wrote; a comment from before records has none.
export function splitRecord(text: string): { summary: string; record: string } {
  const i = text.lastIndexOf(RECORD_MARK);
  return i < 0 ? { summary: text, record: "" } : { summary: text.slice(0, i), record: text.slice(i + RECORD_MARK.length) };
}
