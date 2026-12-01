// Web standards only: this file runs in a Cloudflare worker.
export type SessionEvent = {
  action: "created" | "prompted";
  sessionId: string;
  issueId: string | null;
  appUserId: string;
  stop: boolean;
  createdAt: string;
};

const enc = new TextEncoder();
const MAX_AGE_MS = 60_000;

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
}

// crypto.subtle.verify compares in constant time.
export async function verifySignature(rawBody: string, signatureHex: string | null, secret: string): Promise<boolean> {
  const sig = signatureHex && hexToBytes(signatureHex);
  if (!sig) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, sig, enc.encode(rawBody));
}

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

// The body is untrusted JSON: check every field, never throw.
export function parseEvent(body: unknown, now: number): SessionEvent | { ignore: string } {
  const b = obj(body);
  if (!b || b.type !== "AgentSessionEvent") return { ignore: "not an agent session event" };
  if (b.action !== "created" && b.action !== "prompted") return { ignore: "unknown action" };
  if (typeof b.webhookTimestamp !== "number" || Math.abs(now - b.webhookTimestamp) > MAX_AGE_MS)
    return { ignore: "missing or stale timestamp" };
  const session = obj(b.agentSession);
  const sessionId = str(session?.id);
  const appUserId = str(b.appUserId);
  const createdAt = str(b.createdAt);
  if (!sessionId || !appUserId || !createdAt || Number.isNaN(Date.parse(createdAt))) return { ignore: "missing fields" };
  const issueId = session?.issueId ?? null;
  if (issueId !== null && !str(issueId)) return { ignore: "odd issueId" };
  return {
    action: b.action,
    sessionId,
    issueId: issueId as string | null,
    appUserId,
    stop: b.action === "prompted" && obj(b.agentActivity)?.signal === "stop",
    createdAt,
  };
}
