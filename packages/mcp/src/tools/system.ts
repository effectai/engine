import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { EffectApiClient } from "../client.js";
import type { McpConfig } from "../config.js";
import { runTool } from "../result.js";

type CapabilitiesResponse = {
  capabilities: {
    id: string;
    name: string;
    category: string;
    description: string;
  }[];
  total: number;
};

type HealthResponse = {
  status: string;
  uptimeMs: number;
  timestamp: string;
};

export const registerSystemTools = (
  server: McpServer,
  client: EffectApiClient,
  config: McpConfig,
): void => {
  server.registerTool(
    "list_capabilities",
    {
      description:
        "List the worker capabilities a job may filter on (e.g. a language, " +
        "a hardware requirement). This is a closed vocabulary: the " +
        "'capability' field of estimate_job / create_job accepts only an id " +
        "from this list and rejects anything else, so call this first " +
        "whenever a job should reach only qualified workers. Omitting " +
        "'capability' lets any worker take the task, which is usually what " +
        "you want.",
      annotations: { readOnlyHint: true },
    },
    async () =>
      runTool(() =>
        client.request<CapabilitiesResponse>("/capabilities", {
          retryOnNetworkError: true,
        }),
      ),
  );

  server.registerTool(
    "get_api_health",
    {
      description:
        "Check that the Effect API is reachable and that this server's URL " +
        "and API key are configured correctly. Use it to diagnose failures " +
        "before assuming a job or template problem. Also returns " +
        "'consoleUrl', the browser UI for this deployment, which is where a " +
        "user signs up for a key if this server has none.",
      annotations: { readOnlyHint: true },
    },
    async () =>
      runTool(async () => {
        const health = await client.request<HealthResponse>("/health", {
          retryOnNetworkError: true,
        });
        let key: string;
        try {
          await client.request("/account", { retryOnNetworkError: true });
          key = "valid";
        } catch (err) {
          key = err instanceof Error ? `rejected: ${err.message}` : "rejected";
        }
        return {
          api: health.status,
          apiUrl: client.baseUrl,
          uptimeMs: health.uptimeMs,
          timestamp: health.timestamp,
          apiKey: key,
          consoleUrl: config.consoleUrl,
        };
      }),
  );
};
