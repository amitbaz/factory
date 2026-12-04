// An error whose message is fixed text or an HTTP status, never response bodies, tokens or
// ticket text, so the worker may log it. Everything else is logged by class name only.
export class SafeError extends Error {
  override name = "SafeError";
}

// sandcastle's fixed messages for a station's missing or bad <result>, matched whole, so nothing else gets through.
const STRUCTURED_OUTPUT = /^Structured output tag <result> (not found in agent output|contains invalid JSON|failed schema validation)$/;

// What may be logged about an error. Messages only for SafeError and the fixed texts above: any
// other message can carry ticket text (Linear's GraphQL errors), agent output or secrets.
export const describeError = (err: unknown): string =>
  err instanceof SafeError ? `${err.name}: ${err.message}`
  : err instanceof Error && err.name === "StructuredOutputError" && STRUCTURED_OUTPUT.test(err.message) ? `${err.name}: ${err.message}`
  : err instanceof Error ? err.name : typeof err;
