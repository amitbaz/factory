// Checks on a factory run's Actions log, as `gh run view --log` prints it: each line may carry
// a job, step and timestamp prefix, so a line is matched on its end. Pure: no services.

export class LogCheckFailed extends Error {
  override name = "LogCheckFailed";
}

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const timing = (step: string) => new RegExp(`(?:^|\\s)${escapeRegExp(step)} took \\d+(?:\\.\\d+)?s\\s*$`);
const RESULT = /(?:^|\s)Result: (\S+)\s*$/;

// Only "creating the sandbox" counts as an install: "switching stations" and "closing the sandbox" are timed too.
export function assertLog(lines: string[], want: { installs: number; stations: string[]; result: string }): void {
  const problems: string[] = [];
  const count = (re: RegExp) => lines.filter((l) => re.test(l)).length;

  const installs = count(timing("creating the sandbox"));
  if (installs !== want.installs) problems.push(`expected ${want.installs} "creating the sandbox took" line(s), found ${installs}`);
  for (const station of want.stations)
    if (count(timing(station)) === 0) problems.push(`no "${station} took" line`);
  const results = lines.map((l) => RESULT.exec(l)?.[1]).filter((r): r is string => r !== undefined);
  if (results.length === 0) problems.push("no \"Result:\" line");
  else if (results.some((r) => r !== want.result)) problems.push(`expected "Result: ${want.result}", found ${results.map((r) => `"Result: ${r}"`).join(", ")}`);

  if (problems.length > 0) throw new LogCheckFailed(`run log: ${problems.join("; ")}`);
}

// Shorter lines are left out: a word like "Fix" can be in any log.
export const MIN_LINE = 12;

// The ticket's title and body, whole and line by line, must not be in the public log.
export function assertNoTicketText(log: string, texts: string[]): void {
  texts.forEach((text, i) => {
    const whole = text.trim();
    const pieces = [whole, ...whole.split("\n").map((l) => l.trim()).filter((l) => l.length >= MIN_LINE)];
    if (whole !== "" && pieces.some((p) => log.includes(p)))
      throw new LogCheckFailed(`run log contains the ticket's text (text ${i + 1} of ${texts.length})`);
  });
}
