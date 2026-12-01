// Web standards only: this file runs in a Cloudflare worker.
import { checkConditions } from "./conditions.ts";
import { createGitHubApp, type DispatchPayload } from "./github-app.ts";
import { postActivity, type Activity } from "./agent-session.ts";
import { createLinear, getTicket, type Gql } from "./linear.ts";
import { SafeError } from "./safe-error.ts";
import { parseEvent, verifySignature, type SessionEvent } from "./webhook.ts";

export type Env = {
  LINEAR_WEBHOOK_SECRET: string;
  LINEAR_CLIENT_ID: string;
  LINEAR_CLIENT_SECRET: string;
  FACTORY_APP_ID: string;
  FACTORY_APP_PRIVATE_KEY: string;
};

export type Deps = {
  gql?: Gql;
  github?: { dispatch(repo: string, payload: DispatchPayload): Promise<"sent" | "not-installed"> };
  now?: () => number;
};

// Linear gives us 5 s in total and the whole sequence measured 1.8 s, so no call may hang.
const CALL_TIMEOUT_MS = 2500;
export const withTimeout = (fetchFn: typeof fetch, ms = CALL_TIMEOUT_MS): typeof fetch =>
  (input, init) => fetchFn(input, { ...init, signal: AbortSignal.timeout(ms) });

// Module scope, so the Linear token is reused across requests in one isolate.
let linear: { key: string; gql: Gql } | null = null;
function linearFor(env: Env): Gql {
  const key = `${env.LINEAR_CLIENT_ID}:${env.LINEAR_CLIENT_SECRET}`;
  if (linear?.key !== key)
    linear = {
      key,
      gql: createLinear({ clientId: env.LINEAR_CLIENT_ID, clientSecret: env.LINEAR_CLIENT_SECRET },
        withTimeout((input, init) => fetch(input, init))),
    };
  return linear.gql;
}

// Step names and error class names are logged. Messages only for SafeError: any other
// message can carry ticket text (Linear's GraphQL errors) or secrets.
const logError = (step: string, err: unknown) =>
  console.error(`factory: ${step} failed: ${
    err instanceof SafeError ? `${err.name}: ${err.message}` : err instanceof Error ? err.name : typeof err}`);

const TRY_AGAIN: Activity = {
  type: "error",
  body: "Something went wrong while asking the repository to start. If no run appears, reply to try again.",
};

async function decide(
  event: SessionEvent, gql: Gql, env: Env, deps: Deps,
): Promise<{ say: Activity; dispatched: boolean }> {
  if (!event.issueId) return { say: { type: "response", body: "I only work on tickets for now" }, dispatched: false };
  try {
    const ticket = await getTicket(gql, event.issueId);
    const check = checkConditions({ ...ticket, stateType: ticket.state.type }, event.appUserId);
    if (!check.ok)
      return {
        say: { type: "elicitation", body: `I can't start yet:\n${check.missing.map((m) => `- ${m}`).join("\n")}\nReply when that is done.` },
        dispatched: false,
      };
    const github = deps.github ?? createGitHubApp(
      env.FACTORY_APP_ID, env.FACTORY_APP_PRIVATE_KEY, withTimeout((input, init) => fetch(input, init)));
    const result = await github.dispatch(check.repo, {
      issueId: ticket.id,
      issueIdentifier: ticket.identifier,
      sessionId: event.sessionId,
      requestedAt: event.createdAt,
    });
    if (result === "not-installed")
      return {
        say: { type: "elicitation", body: `The GitHub App is not installed on ${check.repo}. Install it there, then reply to try again.` },
        dispatched: false,
      };
    return { say: { type: "thought", body: `Asked ${check.repo} to start.` }, dispatched: true };
  } catch (err) {
    logError("lookup or dispatch", err);
    return { say: TRY_AGAIN, dispatched: false };
  }
}

export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  const raw = await request.text();
  if (!(await verifySignature(raw, request.headers.get("Linear-Signature"), env.LINEAR_WEBHOOK_SECRET)))
    return new Response("unauthorized", { status: 401 });

  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new Response("ignored"); }
  const event = parseEvent(body, (deps.now ?? Date.now)());
  // A stop is never a reply: nothing runs here, and the script watches Linear itself.
  if ("ignore" in event || event.stop) return new Response("ignored");

  const gql = deps.gql ?? linearFor(env);
  const { say, dispatched } = await decide(event, gql, env, deps);
  try {
    await postActivity(gql, event.sessionId, say);
  } catch (err) {
    logError("posting to the session", err);
    // Once the dispatch is out, a missing message must not make Linear retry it.
    return new Response("could not post", { status: dispatched ? 200 : 500 });
  }
  return new Response("ok");
}

export default { fetch: handle };
