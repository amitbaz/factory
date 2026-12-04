// The text of a pull request, assembled by code: the PR writer supplies only the judgement parts (PrText).
import type { Check } from "./outcome.ts";
import type { ReviewEnd } from "./stations/review.ts";
import { evidenceLines, reviewLines } from "./voice.ts";

export { evidenceLines };

// The first line of prose in a summary, as plain text: the PR shows one sentence per ticket, not its whole comment.
// A collapsible section (`+++ Title` … `+++`, or `>>>` once Linear normalizes it) is detail, never the lead.
export function leadSentence(summary: string): string {
  let folded = false;
  for (const line of summary.split("\n")) {
    const t = line.trim();
    if (/^(\+\+\+|>>>)/.test(t)) { folded = t.length > 3 || !folded; continue; }
    const text = t.replace(/^[#\-*>\s]+/, "").replace(/\*+$/, "").trim();
    if (!folded && text) return text;
  }
  return "";
}

export type PrText = { title: string; why: string; summary: string; decisions: string; mergeDanger: string };

type Named = { identifier: string; title: string };
const join = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
const section = (heading: string, body: string) => (body.trim() ? `## ${heading}\n\n${body}` : "");

export function ticketPrBody(o: {
  text: PrText | null; ticket: Named; summary: string; checks: Check[]; review: ReviewEnd;
}): { title: string; body: string } {
  const { text, review } = o;
  const notes = review.notes.length
    ? `\n\n<details><summary>Non-blocking notes (${review.notes.length})</summary>\n\n` +
      `${review.notes.map((f) => `- \`${f.where}\`: ${f.text}`).join("\n")}\n\n</details>`
    : "";
  return {
    title: text?.title ?? o.ticket.title,
    body: join(
      text?.why ?? leadSentence(o.summary),
      section("Summary", text?.summary ?? ""),
      section("Decisions", text?.decisions ?? ""),
      section("Evidence", evidenceLines(o.checks)),
      section("Merge danger", text?.mergeDanger ?? ""),
      section("Review", reviewLines(review) + notes),
      `Closes ${o.ticket.identifier}`,
    ),
  };
}

export function specPrBody(o: {
  text: PrText | null; spec: Named; tickets: (Named & { summary: string; record: string })[]; mergeChecks: Check[];
}): { title: string; body: string } {
  const { text, spec } = o;
  const tickets = o.tickets.map((t) => `### ${t.identifier}: ${t.title}\n\n${join(leadSentence(t.summary), t.record)}`);
  return {
    title: text?.title ?? spec.title,
    body: join(
      text?.why ?? `Implements ${spec.identifier}: ${spec.title}.`,
      section("Summary", text?.summary ?? ""),
      section("Decisions", text?.decisions ?? ""),
      section("Tickets", tickets.join("\n\n")),
      o.mergeChecks.length ? section("Evidence", `After merging:\n${evidenceLines(o.mergeChecks)}`) : "",
      section("Merge danger", text?.mergeDanger ?? ""),
      `Closes ${[spec, ...o.tickets].map((t) => t.identifier).join(", ")}`,
    ),
  };
}
