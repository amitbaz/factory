// Linear as a person: the suite creates, delegates and deletes tickets with a person's API key or
// OAuth token, never the App's credentials. Ticket reads reuse the factory's own query.
import { getTicket, mutate, setDelegate, type Gql } from "../linear.ts";
import type { E2eLinear } from "./clients.ts";

const GRAPHQL_URL = "https://api.linear.app/graphql";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A personal API key goes in the header as is; an OAuth token as a bearer token.
export function personalGql(key: string, fetchFn: typeof fetch = fetch): Gql {
  const authorization = key.startsWith("lin_api_") ? key : `Bearer ${key}`;
  return async <T>(query: string, variables?: object): Promise<T> => {
    const res = await fetchFn(GRAPHQL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`Linear request failed: HTTP ${res.status}`);
    const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (json.errors?.length) throw new Error(`Linear: ${json.errors[0].message}`);
    return json.data as T;
  };
}

type LabelRow = { id: string; name: string; parent: { name: string } | null; team: { id: string } | null };

// `repo:owner/name` is stored as `owner/name` under a `repo` group, so both shapes match.
export function labelMatches(l: { name: string; parent: string | null }, form: string): boolean {
  return l.name === form || (l.parent !== null && (`${l.parent}:${l.name}` === form || `${l.parent}/${l.name}` === form));
}

export function createE2eLinear(gql: Gql): E2eLinear {
  async function label(teamId: string, form: string, teamKey: string): Promise<string> {
    const names = [...new Set([form, form.slice(form.indexOf(":") + 1)])];
    const { issueLabels } = await gql<{ issueLabels: { nodes: LabelRow[] } }>(
      `query($names: [String!]) { issueLabels(first: 50, filter: { name: { in: $names } }) {
        nodes { id name parent { name } team { id } } } }`, { names });
    const found = issueLabels.nodes.filter((l) =>
      (l.team === null || l.team.id === teamId) && labelMatches({ name: l.name, parent: l.parent?.name ?? null }, form));
    if (found.length !== 1) throw new Error(`Linear label "${form}" ${found.length ? "is ambiguous" : "was not found"} in team ${teamKey}`);
    return found[0].id;
  }

  async function user(foreman: string): Promise<string> {
    if (UUID.test(foreman)) return foreman;
    const { users } = await gql<{ users: { nodes: { id: string; name: string; displayName: string }[] } }>(
      `query { users(first: 250) { nodes { id name displayName } } }`);
    const found = users.nodes.filter((u) => u.name === foreman || u.displayName === foreman);
    if (found.length !== 1)
      throw new Error(`Linear user "${foreman}" ${found.length ? "is ambiguous" : "was not found"}: set E2E_FOREMAN to its id`);
    return found[0].id;
  }

  return {
    async resolve(c) {
      const { teams } = await gql<{ teams: { nodes: { id: string }[] } }>(
        `query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id } } }`, { key: c.linearTeam });
      const teamId = teams.nodes[0]?.id;
      if (!teamId) throw new Error(`Linear team ${c.linearTeam} was not found`);
      return {
        teamId,
        markerLabelId: await label(teamId, c.markerLabel, c.linearTeam),
        repoLabelId: await label(teamId, c.repoLabel, c.linearTeam),
        foremanId: await user(c.foreman),
      };
    },
    async createIssue(input) {
      const res = await gql<{ issueCreate: { success: boolean; issue: { id: string; identifier: string; url: string; branchName: string } | null } }>(
        `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url branchName } } }`,
        { input });
      if (!res.issueCreate.success || !res.issueCreate.issue) throw new Error("Linear issueCreate did not succeed");
      return res.issueCreate.issue;
    },
    delegate: (issueId, userId) => setDelegate(gql, issueId, userId),
    ticket: (issueId) => getTicket(gql, issueId),
    deleteIssue: (id) => mutate(gql, "issueDelete", `mutation($id: String!) { issueDelete(id: $id) { success } }`, { id }),
  };
}
