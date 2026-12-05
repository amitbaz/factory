// The suite's configuration, from env (npm run e2e also reads e2e.env). Nothing about a particular
// factory lives in code: the target repo, team, labels and the Foreman's names are all set here.

export type E2eConfig = {
  targetRepo: string;           // owner/name of the repo the suite holds and the tickets name
  callerPath: string;           // the target's caller workflow
  restoreRef: string;           // where the caller points when the suite lets go
  linearTeam: string;           // team key
  markerLabel: string;          // marks a ticket as the suite's
  repoLabel: string;            // the target's `repo:` label, as typed in Linear
  foreman: string;              // the App's Linear user: its id, or its name
  appBot: string;               // the App's GitHub bot login, the expected PR author
  runTimeoutMs: number;
  ciTimeoutMs: number;
  lockStaleMs: number;
  pollMs: number;
  linearKey: string;            // a person's Linear API key or OAuth token, not the App's
  githubToken: string;          // contents and workflows write on the target, plus PRs and Actions
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const REF = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export const isRef = (ref: string): boolean => REF.test(ref);

export function loadConfig(env: Record<string, string | undefined>): E2eConfig {
  const missing: string[] = [];
  const invalid: string[] = [];
  const required = (name: string) => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? "";
  };
  const optional = (name: string, fallback: string) => env[name]?.trim() || fallback;
  const minutes = (name: string, fallback: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback * 60_000;
    const n = Number(raw);
    if (!(n > 0)) invalid.push(`${name} must be a positive number of minutes`);
    return n * 60_000;
  };

  const targetRepo = required("E2E_TARGET_REPO");
  const config: E2eConfig = {
    targetRepo,
    callerPath: optional("E2E_CALLER_PATH", ".github/workflows/factory.yml"),
    restoreRef: optional("E2E_RESTORE_REF", "main"),
    linearTeam: required("E2E_LINEAR_TEAM"),
    markerLabel: required("E2E_MARKER_LABEL"),
    repoLabel: optional("E2E_REPO_LABEL", `repo:${targetRepo}`),
    foreman: required("E2E_FOREMAN"),
    appBot: required("E2E_APP_BOT"),
    runTimeoutMs: minutes("E2E_RUN_TIMEOUT_MINUTES", 60),
    ciTimeoutMs: minutes("E2E_CI_TIMEOUT_MINUTES", 30),
    lockStaleMs: minutes("E2E_LOCK_STALE_MINUTES", 180),
    pollMs: 15_000,
    linearKey: required("E2E_LINEAR_API_KEY"),
    githubToken: required("E2E_GITHUB_TOKEN"),
  };
  if (targetRepo && !REPO.test(targetRepo)) invalid.push("E2E_TARGET_REPO must be owner/name");
  if (!isRef(config.restoreRef)) invalid.push("E2E_RESTORE_REF is not a valid ref");

  const problems = [
    ...(missing.length ? [`missing ${missing.join(", ")}`] : []),
    ...invalid,
  ];
  if (problems.length > 0) throw new ConfigError(`e2e configuration: ${problems.join("; ")}`);
  return config;
}
