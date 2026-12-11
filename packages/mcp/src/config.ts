import { effectToLamports } from "./units.js";

export const DEFAULT_API_URL = "https://api.effect.ai";
export const consoleUrlFor = (apiUrl: string): string => `${apiUrl}/`;

export type McpConfig = {
  apiUrl: string;
  apiKey: string;
  consoleUrl: string;
  maxJobCostLamports?: bigint;
};

export class ConfigError extends Error {}

export const loadConfig = (env: NodeJS.ProcessEnv): McpConfig => {
  const apiUrl = (env.EFFECT_API_URL?.trim() || DEFAULT_API_URL).replace(
    /\/+$/,
    "",
  );
  const consoleUrl = consoleUrlFor(apiUrl);

  const apiKey = env.EFFECT_API_KEY?.trim();
  if (!apiKey)
    throw new ConfigError(
      "EFFECT_API_KEY is not set. Sign up for one without leaving the " +
        `terminal:\n\n  curl -X POST ${apiUrl}/v1/signup \\\n` +
        "    -H 'content-type: application/json' \\\n" +
        `    -d '{"name": "Your project name"}'\n\n` +
        'That returns {"key": "eff_live_..."} once; there is no way to read ' +
        "it again afterwards (signups are limited to 3 per IP per day). Or " +
        `create the account in a browser at ${consoleUrl}. Either way, set ` +
        "the key as EFFECT_API_KEY in this server's entry in your MCP " +
        "client's config and restart it.",
    );

  let maxJobCostLamports: bigint | undefined;
  const maxJobCost = env.EFFECT_MAX_JOB_COST?.trim();
  if (maxJobCost) {
    try {
      maxJobCostLamports = effectToLamports(maxJobCost);
    } catch {
      throw new ConfigError(
        `EFFECT_MAX_JOB_COST must be an EFFECT amount with up to 6 decimals (got "${maxJobCost}").`,
      );
    }
  }

  return { apiUrl, apiKey, consoleUrl, maxJobCostLamports };
};
