// A spec's checklist on its session: plan, build and merge for each wave, then the pull request.
// Only the start and merge jobs write it: builders run in parallel, and a whole-array update from each would race.
import type { PlanStatus, PlanStep } from "../../agent-session.ts";
import { SPEC_PLAN } from "../../voice.ts";

// Earlier waves read as done: a wave only follows one whose merge was pushed.
export function specChecklist(
  wave: number, now: { plan: PlanStatus; build: PlanStatus; merge: PlanStatus } | null, pr: PlanStatus,
): PlanStep[] {
  const steps = (n: number, s: { plan: PlanStatus; build: PlanStatus; merge: PlanStatus }): PlanStep[] => [
    { content: SPEC_PLAN.plan(n), status: s.plan },
    { content: SPEC_PLAN.build(n), status: s.build },
    { content: SPEC_PLAN.merge(n), status: s.merge },
  ];
  const done = { plan: "completed", build: "completed", merge: "completed" } as const;
  const past = Array.from({ length: wave - 1 }, (_, i) => steps(i + 1, done)).flat();
  return [...past, ...(now ? steps(wave, now) : []), { content: SPEC_PLAN.pr, status: pr }];
}
