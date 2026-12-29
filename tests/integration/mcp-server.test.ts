import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { AppConfig } from "../../src/config/env.js";
import { createApiInspectorServer } from "../../src/server.js";
import type { HttpClient, HttpRequestOptions, NormalizedHttpResponse } from "../../src/services/http-client.js";

const config: AppConfig = Object.freeze({
  baseUrl: new URL("http://127.0.0.1:3000"),
  allowedMethods: Object.freeze(["GET", "HEAD", "OPTIONS"] as const),
  timeoutMs: 1_000,
  maxRequestBytes: 1_024,
  maxResponseBytes: 4_096,
  healthPath: "/health",
});

class RecordingHttpClient implements HttpClient {
  lastOptions?: HttpRequestOptions;
  async request(options: HttpRequestOptions): Promise<NormalizedHttpResponse> {
    this.lastOptions = options;
    return {
      status: 500,
      statusText: "Internal Server Error",
      ok: false,
      durationMs: 3,
      contentType: "application/json",
      bodyKind: "json",
      body: { issue: "expected test response" },
      responseBytes: 30,
      headers: {},
    };
  }
}

describe("send_request MCP tool", () => {
  it("registers the tool and returns HTTP failures as ordinary result data", async () => {
    const httpClient = new RecordingHttpClient();
    const server = createApiInspectorServer(config, httpClient);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toEqual([
        "send_request", "validate_response", "compare_responses", "generate_curl", "check_api_health",
      ]);

      const result = await client.callTool({
        name: "send_request",
        arguments: { method: "GET", path: "/users", query: { tag: ["one", "two"] } },
      });
      expect(result.isError).not.toBe(true);
      expect(JSON.parse((result.content[0] as { text: string }).text).response.status).toBe(500);
      expect(httpClient.lastOptions?.url.href).toContain("tag=one&tag=two");

      const blocked = await client.callTool({
        name: "send_request",
        arguments: { method: "POST", path: "/users" },
      });
      expect(blocked.isError).toBe(true);

      const unsafePath = await client.callTool({
        name: "send_request",
        arguments: { method: "GET", path: "//outside.example" },
      });
      expect(unsafePath.isError).toBe(true);
      expect(JSON.parse((unsafePath.content[0] as { text: string }).text).error).toMatch(/protocol-relative/i);

      const curl = await client.callTool({
        name: "generate_curl",
        arguments: {
          method: "GET",
          path: "/search",
          query: { q: "it's fine", api_key: "secret-query" },
          headers: { "X-API-Key": "secret-header", "X-Note": "it's fine" },
        },
      });
      const curlText = JSON.parse((curl.content[0] as { text: string }).text).command as string;
      expect(curlText).toContain("<REDACTED>");
      expect(curlText).not.toContain("secret-query");
      expect(curlText).not.toContain("secret-header");
      expect(curlText).toContain("it'\\''s fine");

      const health = await client.callTool({ name: "check_api_health", arguments: {} });
      expect(JSON.parse((health.content[0] as { text: string }).text)).toMatchObject({
        reachable: true,
        healthy: false,
        status: 500,
        path: "/health",
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("starts over stdio and serves all five tools without writing a startup banner", async () => {
    const invalidEnv = Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !entry[0].startsWith("API_")),
    );
    const invalidStartup = spawnSync(process.execPath, ["dist/index.js"], { cwd: process.cwd(), env: invalidEnv, encoding: "utf8" });
    expect(invalidStartup.status).toBe(1);
    expect(invalidStartup.stdout).toBe("");
    expect(invalidStartup.stderr).toContain("API_BASE_URL is required");

    const api = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (path === "/health") {
        response.statusCode = 204;
        response.end();
      } else {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ path }));
      }
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const address = api.address() as AddressInfo;
    const env = Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
    env.API_BASE_URL = `http://127.0.0.1:${address.port}`;
    env.API_ALLOWED_METHODS = "GET,HEAD,OPTIONS";
    env.API_HEALTH_PATH = "/health";

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["dist/index.js"],
      cwd: process.cwd(),
      env,
      stderr: "pipe",
    });
    let serverStderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => { serverStderr += chunk.toString("utf8"); });
    const client = new Client({ name: "stdio-test-client", version: "1.0.0" });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual([
        "send_request", "validate_response", "compare_responses", "generate_curl", "check_api_health",
      ]);

      const sent = await client.callTool({ name: "send_request", arguments: { method: "GET", path: "/users" } });
      expect(JSON.parse((sent.content[0] as { text: string }).text).response.status).toBe(200);
      const validated = await client.callTool({
        name: "validate_response",
        arguments: { data: { id: 1 }, schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] } },
      });
      expect(JSON.parse((validated.content[0] as { text: string }).text).valid).toBe(true);
      const compared = await client.callTool({ name: "compare_responses", arguments: { before: { id: 1 }, after: { id: 2 } } });
      expect(JSON.parse((compared.content[0] as { text: string }).text).differenceCount).toBe(1);
      const generated = await client.callTool({ name: "generate_curl", arguments: { method: "GET", path: "/users" } });
      expect(JSON.parse((generated.content[0] as { text: string }).text).command).toContain("curl");
      const health = await client.callTool({ name: "check_api_health", arguments: {} });
      expect(JSON.parse((health.content[0] as { text: string }).text)).toMatchObject({ reachable: true, healthy: true, status: 204 });
    } catch (error) {
      throw new Error(`stdio server failed: ${serverStderr}`, { cause: error });
    } finally {
      await client.close().catch(() => undefined);
      await new Promise<void>((resolve, reject) => api.close((error) => error ? reject(error) : resolve()));
    }
  });
});
