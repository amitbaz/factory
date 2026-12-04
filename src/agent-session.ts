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

// A tool use, shown in the session as "action parameter". An ephemeral one is replaced by the next activity.
export function postAction(
  gql: Gql, sessionId: string, a: { action: string; parameter: string; ephemeral?: boolean },
): Promise<void> {
  return mutate(gql, "agentActivityCreate",
    `mutation($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success } }`,
    {
      input: {
        agentSessionId: sessionId,
        content: { type: "action", action: a.action, parameter: a.parameter },
        ephemeral: a.ephemeral,
      },
    });
}

const updateSession = (gql: Gql, sessionId: string, input: object) =>
  mutate(gql, "agentSessionUpdate",
    `mutation($id: String!, $input: AgentSessionUpdateInput!) { agentSessionUpdate(id: $id, input: $input) { success } }`,
    { id: sessionId, input });

export function addLink(gql: Gql, sessionId: string, label: string, url: string): Promise<void> {
  return updateSession(gql, sessionId, { addedExternalUrls: [{ label, url }] });
}

export type PlanStatus = "pending" | "inProgress" | "completed" | "canceled";
export type PlanStep = { content: string; status: PlanStatus };

// The session's checklist (developer preview). Linear replaces the whole array on every update.
export function setPlan(gql: Gql, sessionId: string, plan: PlanStep[]): Promise<void> {
  return updateSession(gql, sessionId, { plan });
}

// The session's title in Linear, 1 to 255 characters.
export function setSummary(gql: Gql, sessionId: string, summary: string): Promise<void> {
  return updateSession(gql, sessionId, { summary });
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
