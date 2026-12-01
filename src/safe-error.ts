// An error whose message is fixed text or an HTTP status, never response bodies, tokens or
// ticket text, so the worker may log it. Everything else is logged by class name only.
export class SafeError extends Error {
  override name = "SafeError";
}

// What may be logged about an error. Messages only for SafeError: any other message can
// carry ticket text (Linear's GraphQL errors), agent output or secrets.
export const describeError = (err: unknown): string =>
  err instanceof SafeError ? `${err.name}: ${err.message}` : err instanceof Error ? err.name : typeof err;
