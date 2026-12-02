// Web standards only: this file runs in a Cloudflare worker.
import { SafeError } from "./safe-error.ts";

export type DispatchPayload = { issueId: string; issueIdentifier: string; sessionId: string; requestedAt: string };

const API = "https://api.github.com";
const enc = new TextEncoder();

const b64url = (b: ArrayBuffer | string) =>
  btoa(String.fromCharCode(...(typeof b === "string" ? enc.encode(b) : new Uint8Array(b))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// Error messages carry the HTTP status only, never response bodies, tokens or keys.
export function createGitHubApp(appId: string, privateKeyPem: string, fetchFn: typeof fetch = fetch) {
  // Secret stores often hold the PEM on one line with literal \n.
  const pem = privateKeyPem.replace(/\\n/g, "\n");
  if (pem.includes("BEGIN RSA PRIVATE KEY"))
    throw new SafeError("FACTORY_APP_PRIVATE_KEY is PKCS#1: convert the key to PKCS#8 (openssl pkcs8 -topk8 -nocrypt)");

  async function appJwt(): Promise<string> {
    const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----|\s/g, "")), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const now = Math.floor(Date.now() / 1000);
    const input = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
      JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }))}`;
    return `${input}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(input)))}`;
  }

  const call = (url: string, token: string, init: RequestInit = {}) =>
    fetchFn(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "factory",
      },
    });

  // null when the App is not installed on the repo.
  async function installationToken(repo: string, permissions: Record<string, "read" | "write">): Promise<string | null> {
    // repo's path segments are validated by the worker (checkConditions); the runner passes GITHUB_REPOSITORY.
    const jwt = await appJwt();
    const inst = await call(`${API}/repos/${repo}/installation`, jwt);
    if (inst.status === 404) return null;
    if (!inst.ok) throw new SafeError(`GitHub installation lookup failed: HTTP ${inst.status}`);
    const { id } = (await inst.json()) as { id: number };

    const tok = await call(`${API}/app/installations/${id}/access_tokens`, jwt, {
      method: "POST",
      body: JSON.stringify({ repositories: [repo.split("/")[1]], permissions }),
    });
    if (!tok.ok) throw new SafeError(`GitHub token request failed: HTTP ${tok.status}`);
    return ((await tok.json()) as { token: string }).token;
  }

  return {
    installationToken,

    async appSlug(): Promise<string> {
      const res = await call(`${API}/app`, await appJwt());
      if (!res.ok) throw new SafeError(`GitHub App lookup failed: HTTP ${res.status}`);
      return ((await res.json()) as { slug: string }).slug;
    },

    async dispatch(repo: string, payload: DispatchPayload): Promise<"sent" | "not-installed"> {
      const token = await installationToken(repo, { contents: "write" });
      if (token === null) return "not-installed";

      const res = await call(`${API}/repos/${repo}/dispatches`, token, {
        method: "POST",
        body: JSON.stringify({ event_type: "implement-ticket", client_payload: payload }),
      });
      if (res.status !== 204) throw new SafeError(`GitHub dispatch failed: HTTP ${res.status}`);
      return "sent";
    },
  };
}
