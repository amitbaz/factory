// Web standards only: this file runs in a Cloudflare worker and in a Node script.
import type { Label } from "./conditions.ts";
import { SafeError } from "./safe-error.ts";

export const LINEAR_SCOPES = "read,write,app:assignable,app:mentionable";

const TOKEN_URL = "https://api.linear.app/oauth/token";
const GRAPHQL_URL = "https://api.linear.app/graphql";

export type Gql = <T>(query: string, variables?: object) => Promise<T>;

// Error messages carry the status only, never response bodies, tokens or secrets.
export function createLinear(
  creds: { clientId: string; clientSecret: string },
  fetchFn: typeof fetch = fetch,
): Gql {
  type Cached = { token: Promise<string>; expiresAt: number };
  let cached: Cached | null = null;

  function newToken(): Cached {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      scope: LINEAR_SCOPES,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    });
    const entry: Cached = { expiresAt: Infinity, token: Promise.resolve("") };
    entry.token = (async () => {
      const res = await fetchFn(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      if (!res.ok) throw new SafeError(`Linear token request failed: HTTP ${res.status}`);
      const json = (await res.json()) as { access_token: string; expires_in: number };
      entry.expiresAt = Date.now() + (json.expires_in - 60) * 1000;
      return json.access_token;
    })();
    // A failed request must not stay cached for the next caller.
    entry.token.catch(() => { if (cached === entry) cached = null; });
    return entry;
  }

  function current(): Cached {
    if (!cached || cached.expiresAt <= Date.now()) cached = newToken();
    return cached;
  }

  async function send(entry: Cached, query: string, variables?: object): Promise<Response> {
    return fetchFn(GRAPHQL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await entry.token}` },
      body: JSON.stringify({ query, variables }),
    });
  }

  return async <T>(query: string, variables?: object): Promise<T> => {
    let used = current();
    let res = await send(used, query, variables);
    if (res.status === 401) {
      if (cached === used) cached = null; // concurrent 401s share one replacement
      used = current();
      res = await send(used, query, variables);
    }
    if (!res.ok) throw new SafeError(`Linear request failed: HTTP ${res.status}`);
    const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (json.errors?.length) throw new Error(json.errors[0].message);
    return json.data as T;
  };
}

export type State = { id: string; name: string; type: string; position: number };
export type Ticket = {
  id: string; identifier: string; title: string; description: string; url: string; branchName: string;
  delegateId: string | null;
  state: State;
  teamStates: State[];
  labels: Label[];
  comments: { author: string; authorId: string | null; body: string; createdAt: string }[];
};

const STATE = "id name type position";

type IssueData = {
  id: string; identifier: string; title: string; description: string | null; url: string; branchName: string;
  delegate: { id: string } | null;
  state: State;
  team: { states: { nodes: State[] } };
  labels: { nodes: { name: string; parent: { name: string } | null }[] };
  comments: { nodes: { body: string; createdAt: string; user: { id: string; name: string } | null }[] };
};

export async function getTicket(gql: Gql, issueId: string): Promise<Ticket> {
  const { issue } = await gql<{ issue: IssueData }>(
    `query($id: String!) { issue(id: $id) {
      id identifier title description url branchName
      delegate { id }
      state { ${STATE} }
      team { states(first: 100) { nodes { ${STATE} } } }
      labels(first: 50) { nodes { name parent { name } } }
      comments(first: 100) { nodes { body createdAt user { id name } } }
    } }`,
    { id: issueId },
  );
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description ?? "",
    url: issue.url,
    branchName: issue.branchName,
    delegateId: issue.delegate?.id ?? null,
    state: issue.state,
    teamStates: issue.team.states.nodes,
    labels: issue.labels.nodes.map((l) => ({ name: l.name, parent: l.parent?.name ?? null })),
    // Linear returns connections newest first.
    comments: issue.comments.nodes
      .map((c) => ({ author: c.user?.name ?? "unknown", authorId: c.user?.id ?? null, body: c.body, createdAt: c.createdAt }))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
  };
}

export async function appUserId(gql: Gql): Promise<string> {
  return (await gql<{ viewer: { id: string } }>(`query { viewer { id } }`)).viewer.id;
}

export async function mutate(gql: Gql, field: string, query: string, variables: object): Promise<void> {
  const res = await gql<Record<string, { success: boolean }>>(query, variables);
  if (!res[field]?.success) throw new SafeError(`Linear ${field} did not succeed`);
}

export function setState(gql: Gql, issueId: string, stateId: string): Promise<void> {
  return mutate(gql, "issueUpdate",
    `mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }`,
    { id: issueId, stateId });
}

export function clearDelegate(gql: Gql, issueId: string): Promise<void> {
  return mutate(gql, "issueUpdate",
    `mutation($id: String!, $delegateId: String) { issueUpdate(id: $id, input: { delegateId: $delegateId }) { success } }`,
    { id: issueId, delegateId: null });
}

export function postComment(gql: Gql, issueId: string, body: string): Promise<void> {
  return mutate(gql, "commentCreate",
    `mutation($issueId: String!, $body: String!) { commentCreate(input: { issueId: $issueId, body: $body }) { success } }`,
    { issueId, body });
}

// False when no label of that exact name belongs to the workspace or the ticket's team.
export async function addLabel(gql: Gql, issueId: string, name: string): Promise<boolean> {
  const { issue } = await gql<{ issue: { team: { id: string } } }>(
    `query($id: String!) { issue(id: $id) { team { id } } }`, { id: issueId });
  const { issueLabels } = await gql<{ issueLabels: { nodes: { id: string; team: { id: string } | null }[] } }>(
    `query($name: String!) { issueLabels(filter: { name: { eq: $name } }) { nodes { id team { id } } } }`, { name });
  const label = issueLabels.nodes.find((l) => !l.team || l.team.id === issue.team.id);
  if (!label) return false;
  await mutate(gql, "issueAddLabel",
    `mutation($id: String!, $labelId: String!) { issueAddLabel(id: $id, labelId: $labelId) { success } }`,
    { id: issueId, labelId: label.id });
  return true;
}

export function addEyes(gql: Gql, issueId: string): Promise<void> {
  return mutate(gql, "reactionCreate",
    `mutation($issueId: String!, $emoji: String!) { reactionCreate(input: { issueId: $issueId, emoji: $emoji }) { success } }`,
    { issueId, emoji: "eyes" });
}

// Whoever made the move: a person may restore a ticket whose run died.
export async function leftStartedAfter(gql: Gql, issueId: string, since: string): Promise<boolean> {
  const { issue } = await gql<{ issue: { history: { nodes: {
    createdAt: string;
    fromState: { type: string } | null; toState: { type: string } | null;
  }[] } } }>(
    `query($id: String!) { issue(id: $id) { history(first: 50) { nodes {
      createdAt fromState { type } toState { type }
    } } } }`,
    { id: issueId },
  );
  return issue.history.nodes.some((h) =>
    h.fromState?.type === "started" && ["triage", "backlog", "unstarted"].includes(h.toState?.type ?? "") &&
    Date.parse(h.createdAt) > Date.parse(since));
}

export function pickStates(states: State[]): { inProgress?: State; inReview?: State } {
  const started = states.filter((s) => s.type === "started").sort((a, b) => a.position - b.position);
  return {
    inProgress: started[0],
    inReview: started.find((s) => s.name.toLowerCase() === "in review"),
  };
}
