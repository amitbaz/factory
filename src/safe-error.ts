// An error whose message is fixed text or an HTTP status, never response bodies, tokens or
// ticket text, so the worker may log it. Everything else is logged by class name only.
export class SafeError extends Error {
  override name = "SafeError";
}
