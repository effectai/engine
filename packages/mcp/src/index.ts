#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, loadConfig } from "./config.js";
import { SERVER_VERSION, buildServer } from "./server.js";

const main = async (): Promise<void> => {
  const config = loadConfig(process.env);
  const server = buildServer(config);
  await server.connect(new StdioServerTransport());
  console.error(
    `effect-mcp v${SERVER_VERSION} connected (API: ${config.apiUrl}, ` +
      `console: ${config.consoleUrl})`,
  );
};

main().catch((err) => {
  if (err instanceof ConfigError) console.error(err.message);
  else console.error("effect-mcp failed to start:", err);
  process.exit(1);
});
