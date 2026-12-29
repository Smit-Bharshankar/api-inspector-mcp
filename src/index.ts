#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config/env.js";
import { createApiInspectorServer } from "./server.js";

try {
  const config = loadConfig();
  serveStdio(() => createApiInspectorServer(config));
} catch (error) {
  const message = error instanceof Error ? error.message : "Invalid server configuration.";
  process.stderr.write(`api-inspector-mcp: ${message}\n`);
  process.exitCode = 1;
}
