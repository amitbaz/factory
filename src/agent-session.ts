// Every Linear agent-session API call lives here.
import { mutate, type Gql } from "./linear.ts";

export type Activity = {
  type: "thought" | "response" | "elicitation" | "error";
  body: string;
  ephemeral?: boolean;
};

export function postActivity(gql: Gql, sessionId: string, activity: Activity): Promise<void> {
  return mutate(gql, "agentActivityCreate",
    `mutation($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success } }`,
    {
      input: {
        agentSessionId: sessionId,
        content: { type: activity.type, body: activity.body },
        ephemeral: activity.ephemeral,
      },
    });
}

// A tool use, shown in the session as "action parameter".
export function postAction(gql: Gql, sessionId: string, action: string, parameter: string): Promise<void> {
  return mutate(gql, "agentActivityCreate",
    `mutation($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success } }`,
    { input: { agentSessionId: sessionId, content: { type: "action", action, parameter } } });
}

export function addLink(gql: Gql, sessionId: string, label: string, url: string): Promise<void> {
  return mutate(gql, "agentSessionUpdate",
    `mutation($id: String!, $input: AgentSessionUpdateInput!) { agentSessionUpdate(id: $id, input: $input) { success } }`,
    { id: sessionId, input: { addedExternalUrls: [{ label, url }] } });
}

type ActivityNode = {
  createdAt: string;
  signal: string | null;
  content: { __typename: string; body?: string };
};

export async function getSession(gql: Gql, sessionId: string): Promise<{
  stopRequestedAt: string | null;
  dismissedAt: string | null;
  messages: { from: "person" | "agent"; body: string }[];
}> {
  const { agentSession } = await gql<{ agentSession: {
    dismissedAt?: string | null; activities: { nodes: ActivityNode[] };
  } }>(
    `query($id: String!) { agentSession(id: $id) {
      dismissedAt
      activities(first: 100) { nodes {
        createdAt signal
        content { __typename
          ... on AgentActivityPromptContent { body }
          ... on AgentActivityResponseContent { body }
          ... on AgentActivityElicitationContent { body }
          ... on AgentActivityErrorContent { body }
        }
      } }
    } }`,
    { id: sessionId },
  );
  // Linear returns newest first; callers compare stopRequestedAt and dismissedAt with
  // their own start time because sessions are reused.
  const nodes = [...agentSession.activities.nodes]
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const stops = nodes.filter((n) => n.signal === "stop");
  const messages: { from: "person" | "agent"; body: string }[] = [];
  for (const n of nodes) {
    if (n.signal === "stop") continue;
    const t = n.content.__typename;
    const body = n.content.body ?? "";
    if (t === "AgentActivityPromptContent") messages.push({ from: "person", body });
    else if (t === "AgentActivityResponseContent" || t === "AgentActivityElicitationContent" ||
             t === "AgentActivityErrorContent") messages.push({ from: "agent", body });
  }
  return {
    stopRequestedAt: stops.length ? stops[stops.length - 1].createdAt : null,
    dismissedAt: agentSession.dismissedAt ?? null,
    messages,
  };
}
