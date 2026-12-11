import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { EffectApiClient } from "./client.js";
import type { McpConfig } from "./config.js";
import { setConsoleUrl } from "./result.js";
import { registerAccountTools } from "./tools/account.js";
import { registerCompositeTools } from "./tools/composite.js";
import { registerJobTools } from "./tools/jobs.js";
import { registerSystemTools } from "./tools/system.js";
import { registerTemplateTools } from "./tools/templates.js";

export const SERVER_VERSION = "0.1.2";

export const buildServer = (config: McpConfig): McpServer => {
  const client = new EffectApiClient(config.apiUrl, config.apiKey);
  setConsoleUrl(config.consoleUrl);

  const server = new McpServer(
    { name: "effect-ai", version: SERVER_VERSION },
    {
      instructions:
        "Effect AI lets you delegate work to human workers: post microtask " +
        "jobs (labelling, surveys, verification, data collection) and " +
        "collect their answers. Simplest path: ask_humans (one question, N " +
        "distinct people) or label_data (each item reviewed by a person), " +
        "then wait_for_results. Full control path: list_templates or " +
        "create_template to define what workers see, estimate_job to price " +
        "and validate, create_job to post. Always call get_template_guide " +
        "before writing template HTML: templates run in a sandboxed iframe " +
        "and must return answers via postMessage, so one written without the " +
        "guide usually looks right and records nothing. For many items each needing " +
        "several independent answers, create_bulk_survey posts one job per " +
        "row and wait_for_batch_results collects them. Jobs debit EFFECT " +
        "credits upfront. Humans take minutes to hours, not seconds. The " +
        "account balance is topped up manually by the Effect team. " +
        `Everything here is also visible to people in a browser: the Effect console at ${config.consoleUrl} ` +
        "is where the account owner signs up for an API key, tops up credits, " +
        "and watches jobs and results as they come in. Give the user that " +
        "link whenever they need a key, run out of credits, or want to see " +
        "for themselves what the workers are doing.",
    },
  );

  registerAccountTools(server, client, config);
  registerSystemTools(server, client, config);
  registerTemplateTools(server, client);
  registerJobTools(server, client, config);
  registerCompositeTools(server, client, config);

  return server;
};
