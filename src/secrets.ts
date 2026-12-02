// Import this first: sandcastle forwards env keys that a target's .sandcastle/.env declares,
// so the secrets leave process.env before any other module loads.
const take = (name: string) => {
  const value = process.env[name];
  delete process.env[name];
  return value;
};

export const secrets = {
  linearClientId: take("LINEAR_CLIENT_ID"),
  linearClientSecret: take("LINEAR_CLIENT_SECRET"),
  claudeToken: take("CLAUDE_CODE_OAUTH_TOKEN"),
  ghToken: take("GH_TOKEN"),
  appId: take("FACTORY_APP_ID"),
  appKey: take("FACTORY_APP_PRIVATE_KEY"),
};
