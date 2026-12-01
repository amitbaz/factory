// Throwaway probe (Verify first 1, 4 and 6): a Linear agent-session webhook handler that runs
// the real worker sequence with per-request timings. Web standards only. Deleted after use.
// Logs only: ids' presence, action, status, signal, label names, HTTP statuses, milliseconds.

interface Env {
  LINEAR_WEBHOOK_SECRET: string;
  LINEAR_CLIENT_ID: string;
  LINEAR_CLIENT_SECRET: string;
  FACTORY_APP_ID: string;
  FACTORY_APP_PRIVATE_KEY: string; // PKCS#8 PEM
  PROBE_REPO: string; // owner/name
}

const SCOPE = "read,write,app:assignable,app:mentionable";
const enc = new TextEncoder();

const log = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

// fetch with a one-line log: label, HTTP status, milliseconds. Never logs bodies.
async function call(label: string, url: string, init: RequestInit): Promise<Response> {
  const t = Date.now();
  const res = await fetch(url, init);
  log({ call: label, status: res.status, ms: Date.now() - t });
  return res;
}

const b64url = (b: ArrayBuffer | string) => {
  const bytes = typeof b === "string" ? enc.encode(b) : new Uint8Array(b);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
}

async function signatureValid(secret: string, signature: string | null, body: string): Promise<boolean> {
  const sig = signature && hexToBytes(signature);
  if (!sig) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, sig, enc.encode(body));
}

// ---- Linear ----

async function linearToken(env: Env): Promise<string> {
  const res = await call("linear token", "https://api.linear.app/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: SCOPE,
      client_id: env.LINEAR_CLIENT_ID,
      client_secret: env.LINEAR_CLIENT_SECRET,
    }),
  });
  if (!res.ok) throw new Error(`linear token ${res.status}`);
  const { access_token } = (await res.json()) as { access_token?: string };
  if (!access_token) throw new Error("linear token: no access_token");
  return access_token;
}

async function gql<T>(token: string, label: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await call(label, "https://api.linear.app/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`${label} ${res.status}`);
  const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
  // GraphQL reports failures in a 200.
  if (json.errors?.length) throw new Error(`${label} graphql errors: ${json.errors.map((e) => e.message).join("; ")}`);
  return json.data as T;
}

// ---- GitHub ----

async function appJwt(env: Env): Promise<string> {
  const pem = env.FACTORY_APP_PRIVATE_KEY.replace(/\\n/g, "\n");
  const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ iat: now - 60, exp: now + 540, iss: env.FACTORY_APP_ID }),
  )}`;
  return `${input}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(input)))}`;
}

const ghHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "factory",
});

// ---- the probe ----

interface Payload {
  type?: string;
  action?: string;
  appUserId?: string;
  webhookTimestamp?: number;
  agentSession?: { id?: string; issueId?: string; commentId?: string; sourceCommentId?: string; status?: string };
  agentActivity?: { signal?: string };
}

async function handle(env: Env, p: Payload): Promise<void> {
  const s = p.agentSession;
  log({
    event: p.type,
    action: p.action,
    status: s?.status,
    signal: p.agentActivity?.signal,
    sessionId: s?.id, // the id value is logged so the README's dismissal curl has something to query
    has: { issueId: !!s?.issueId, commentId: !!s?.commentId, sourceCommentId: !!s?.sourceCommentId, appUserId: !!p.appUserId },
    webhookAgeMs: p.webhookTimestamp ? Date.now() - p.webhookTimestamp : undefined,
  });
  if (p.type !== "AgentSessionEvent" || !s?.id) return;

  const t0 = Date.now();
  const token = await linearToken(env);

  if (p.action === "prompted") {
    // Stop and dismiss land here. Show where each one is visible.
    const data = await gql<{ agentSession: unknown }>(
      token,
      "linear session",
      `query($id: String!) { agentSession(id: $id) { status dismissedAt activities(last: 10) { nodes { signal content { __typename } } } } }`,
      { id: s.id },
    );
    log({ session: data.agentSession });
    return;
  }
  if (p.action !== "created" || !s.issueId) return;

  const { issue } = await gql<{
    issue: { state: { name: string; type: string }; delegate: { id: string } | null; labels: { nodes: { name: string; parent: { name: string } | null }[] } };
  }>(
    token,
    "linear ticket",
    `query($id: String!) { issue(id: $id) { state { name type } delegate { id } labels(first: 50) { nodes { name parent { name } } } } }`,
    { id: s.issueId },
  );
  log({
    state: issue.state,
    delegateIsApp: issue.delegate?.id === p.appUserId,
    labels: issue.labels.nodes.map((l) => ({ name: l.name, parent: l.parent?.name ?? null })),
  });

  const name = env.PROBE_REPO.split("/")[1];
  const jwt = await appJwt(env);
  const inst = await call("github installation", `https://api.github.com/repos/${env.PROBE_REPO}/installation`, { headers: ghHeaders(jwt) });
  if (!inst.ok) throw new Error(`github installation ${inst.status}`);
  const { id } = (await inst.json()) as { id: number };

  const tok = await call("github token", `https://api.github.com/app/installations/${id}/access_tokens`, {
    method: "POST",
    headers: ghHeaders(jwt),
    body: JSON.stringify({ repositories: [name], permissions: { contents: "write" } }),
  });
  if (!tok.ok) throw new Error(`github token ${tok.status}`);
  const { token: ghToken } = (await tok.json()) as { token: string };

  const disp = await call("github dispatch", `https://api.github.com/repos/${env.PROBE_REPO}/dispatches`, {
    method: "POST",
    headers: ghHeaders(ghToken),
    body: JSON.stringify({ event_type: "probe-ticket", client_payload: { ok: true } }),
  });
  if (disp.status !== 204) throw new Error(`github dispatch ${disp.status}`);

  await gql(
    token,
    "linear activity",
    `mutation($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success } }`,
    { input: { agentSessionId: s.id, content: { type: "thought", body: "probe: dispatched" } } },
  );
  log({ totalMs: Date.now() - t0, note: "worker sequence; excludes cold start and webhookAgeMs" });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
    const body = await request.text();
    if (!(await signatureValid(env.LINEAR_WEBHOOK_SECRET, request.headers.get("Linear-Signature"), body))) {
      log({ rejected: "bad signature" });
      return new Response("unauthorized", { status: 401 });
    }
    try {
      await handle(env, JSON.parse(body) as Payload);
    } catch (err) {
      // Answer 200 so Linear does not retry and muddy the timings.
      log({ error: err instanceof Error ? err.message : String(err) });
    }
    return new Response("ok");
  },
};
