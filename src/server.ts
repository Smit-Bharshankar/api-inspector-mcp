import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { AppConfig, HttpMethod } from "./config/env.js";
import type { HttpClient } from "./services/http-client.js";
import { HttpClientError } from "./services/http-client.js";
import { FetchHttpClient } from "./services/fetch-http-client.js";
import { validateJson } from "./services/response-validator.js";
import { compareJson } from "./services/json-diff.js";
import { buildRequestHeaders } from "./services/fetch-http-client.js";
import { shellQuote } from "./utils/shell-escape.js";
import { ApiPathError, resolveApiUrl } from "./utils/resolve-api-url.js";

const requestSchema = {
  method: z.enum(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().min(1),
  query: z.record(z.string(), z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.union([z.string(), z.number(), z.boolean()])),
  ])).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.json().optional(),
};

function applyQuery(url: URL, query: Record<string, string | number | boolean | Array<string | number | boolean>> | undefined): URL {
  if (!query) return url;
  for (const [key, value] of Object.entries(query)) {
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) url.searchParams.append(key, String(item));
  }
  return url;
}

function createCurlCommand(
  config: AppConfig,
  request: { method: HttpMethod; path: string; query?: Record<string, string | number | boolean | Array<string | number | boolean>>; headers?: Record<string, string>; body?: unknown },
): string {
  if (!config.allowedMethods.includes(request.method)) {
    throw new HttpClientError("invalid-request", `${request.method} is not enabled by API_ALLOWED_METHODS.`);
  }
  const url = applyQuery(resolveApiUrl(config.baseUrl, request.path), request.query);
  const sensitiveQueryNames = /^(?:api[_-]?key|access[_-]?token|auth(?:orization)?|password|secret|token)$/i;
  for (const key of new Set([...url.searchParams.keys()])) {
    if (sensitiveQueryNames.test(key)) url.searchParams.set(key, "<REDACTED>");
  }
  const hasBody = request.body !== undefined;
  if (hasBody && ["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    throw new HttpClientError("invalid-request", `${request.method} requests cannot include a body.`);
  }
  const headers = buildRequestHeaders({
    method: request.method,
    url,
    ...(request.headers ? { headers: request.headers } : {}),
    ...(hasBody ? { body: request.body } : {}),
    timeoutMs: config.timeoutMs,
    maxRequestBytes: config.maxRequestBytes,
    maxResponseBytes: config.maxResponseBytes,
    ...(config.bearerToken ? { bearerToken: config.bearerToken } : {}),
  }, hasBody);
  if (hasBody) {
    const serialized = JSON.stringify(request.body);
    if (serialized === undefined || Buffer.byteLength(serialized, "utf8") > config.maxRequestBytes) {
      throw new HttpClientError("request-too-large", `Request body exceeds the configured ${config.maxRequestBytes}-byte limit or cannot be serialized.`);
    }
  }

  const sensitiveHeaders = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "api-key"]);
  const parts = ["curl", "--request", shellQuote(request.method), "--url", shellQuote(url.href)];
  for (const [name, value] of headers.entries()) {
    const safeValue = sensitiveHeaders.has(name.toLowerCase()) ? "<REDACTED>" : value;
    parts.push("--header", shellQuote(`${name}: ${safeValue}`));
  }
  if (hasBody) parts.push("--data-raw", shellQuote(JSON.stringify(request.body)));
  return `${parts.join(" ")}\n\nSensitive values are redacted. Populate them before running this command.`;
}

function contentResult(value: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function createApiInspectorServer(config: AppConfig, httpClient: HttpClient = new FetchHttpClient()): McpServer {
  const server = new McpServer({ name: "api-inspector-mcp", version: "0.1.0" });
  server.registerTool(
    "send_request",
    {
      title: "Send API request",
      description: "Send one request to the configured API origin. Write methods can change data and are available only when the operator explicitly enables them.",
      inputSchema: requestSchema,
    },
    async ({ method, path, query, headers, body }) => {
      try {
        if (!config.allowedMethods.includes(method)) {
          throw new HttpClientError("invalid-request", `${method} is not enabled by API_ALLOWED_METHODS.`);
        }
        const url = applyQuery(resolveApiUrl(config.baseUrl, path), query);
        const response = await httpClient.request({
          method,
          url,
          ...(headers ? { headers } : {}),
          ...(body !== undefined ? { body } : {}),
          timeoutMs: config.timeoutMs,
          maxRequestBytes: config.maxRequestBytes,
          maxResponseBytes: config.maxResponseBytes,
          ...(config.bearerToken ? { bearerToken: config.bearerToken } : {}),
        });
        return contentResult({ request: { method, path }, response });
      } catch (error) {
        const message = error instanceof HttpClientError || error instanceof ApiPathError
          ? error.message
          : "Request could not be completed because of an internal processing error.";
        return contentResult({ error: message }, true);
      }
    },
  );
  server.registerTool(
    "validate_response",
    {
      title: "Validate JSON response",
      description: "Validate a JSON value against a JSON Schema Draft-07 schema. Local fragment references are allowed; remote schema references are not loaded.",
      inputSchema: {
        data: z.json(),
        schema: z.record(z.string(), z.json()),
      },
    },
    async ({ data, schema }) => {
      try {
        return contentResult(validateJson(data, schema));
      } catch (error) {
        const message = error instanceof Error ? error.message : "The JSON Schema could not be processed.";
        return contentResult({ error: message }, true);
      }
    },
  );
  server.registerTool(
    "compare_responses",
    {
      title: "Compare JSON responses",
      description: "Compare JSON values recursively. Arrays are compared by index, so reordering may appear as multiple changes.",
      inputSchema: {
        before: z.json(),
        after: z.json(),
        maxDifferences: z.number().int().min(1).max(500).optional(),
      },
    },
    async ({ before, after, maxDifferences }) => {
      try {
        return contentResult(compareJson(before, after, maxDifferences ?? 100));
      } catch (error) {
        const message = error instanceof Error ? error.message : "The JSON values could not be compared.";
        return contentResult({ error: message }, true);
      }
    },
  );
  server.registerTool(
    "generate_curl",
    {
      title: "Generate curl command",
      description: "Generate a POSIX shell curl command for the configured API. The command is not executed; sensitive values are redacted and must be supplied before use.",
      inputSchema: requestSchema,
    },
    async (request) => {
      try {
        return contentResult({ command: createCurlCommand(config, request) });
      } catch (error) {
        const message = error instanceof HttpClientError || error instanceof ApiPathError
          ? error.message
          : "The curl command could not be generated safely.";
        return contentResult({ error: message }, true);
      }
    },
  );
  server.registerTool(
    "check_api_health",
    {
      title: "Check API health",
      description: "Send one GET request to the configured API health path. A reachable non-2xx response is reported as unhealthy.",
      inputSchema: {},
    },
    async () => {
      try {
        const response = await httpClient.request({
          method: "GET",
          url: resolveApiUrl(config.baseUrl, config.healthPath),
          timeoutMs: config.timeoutMs,
          maxRequestBytes: config.maxRequestBytes,
          maxResponseBytes: config.maxResponseBytes,
          ...(config.bearerToken ? { bearerToken: config.bearerToken } : {}),
        });
        return contentResult({
          reachable: true,
          healthy: response.status >= 200 && response.status < 300,
          status: response.status,
          durationMs: response.durationMs,
          path: config.healthPath,
        });
      } catch (error) {
        const message = error instanceof HttpClientError ? error.message : "The API health check could not be completed.";
        return contentResult({ error: message }, true);
      }
    },
  );
  return server;
}
