import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FetchHttpClient } from "../../src/services/fetch-http-client.js";
import { HttpClientError } from "../../src/services/http-client.js";

let server: Server;
let origin: string;
const client = new FetchHttpClient();

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (path === "/json") {
      response.setHeader("content-type", "application/json; charset=utf-8");
      response.end(JSON.stringify({ ok: true }));
    } else if (path === "/text") {
      response.setHeader("content-type", "text/plain");
      response.end("hello");
    } else if (path === "/empty") {
      response.statusCode = 204;
      response.end();
    } else if (path === "/invalid-json") {
      response.setHeader("content-type", "application/json");
      response.end("{not json}");
    } else if (path === "/binary") {
      response.setHeader("content-type", "application/octet-stream");
      response.end(Buffer.from([0, 1, 2, 255]));
    } else if (path === "/not-found") {
      response.statusCode = 404;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "missing" }));
    } else if (path === "/failure") {
      response.statusCode = 500;
      response.end("server failure");
    } else if (path === "/delay") {
      await new Promise((resolve) => setTimeout(resolve, 100));
      response.setHeader("content-type", "text/plain");
      response.end("late");
    } else if (path === "/stream-delay") {
      response.setHeader("content-type", "text/plain");
      response.write("first");
      await new Promise((resolve) => setTimeout(resolve, 100));
      response.end("second");
    } else if (path === "/large") {
      response.setHeader("content-type", "text/plain");
      response.write("x".repeat(512));
      response.end("y".repeat(512));
    } else if (path === "/redirect") {
      response.statusCode = 302;
      response.setHeader("location", "/json");
      response.end();
    } else if (path === "/external-redirect") {
      response.statusCode = 302;
      response.setHeader("location", "https://user:secret@outside.example/path");
      response.end();
    } else if (path === "/echo") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ body: Buffer.concat(chunks).toString("utf8"), authorization: request.headers.authorization }));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function request(path: string, overrides: Partial<Parameters<FetchHttpClient["request"]>[0]> = {}) {
  return client.request({
    method: "GET",
    url: new URL(path, origin),
    timeoutMs: 1_000,
    maxRequestBytes: 1_024,
    maxResponseBytes: 4_096,
    ...overrides,
  });
}

describe("FetchHttpClient", () => {
  it("normalizes JSON and text responses", async () => {
    const json = await request("/json");
    expect(json.bodyKind).toBe("json");
    expect(json.body).toEqual({ ok: true });
    expect(json.headers["content-type"]).toMatch(/application\/json/);

    const text = await request("/text");
    expect(text.bodyKind).toBe("text");
    expect(text.body).toBe("hello");
  });

  it("handles empty, invalid JSON, and binary responses", async () => {
    expect((await request("/empty")).bodyKind).toBe("empty");
    const invalid = await request("/invalid-json");
    expect(invalid.bodyKind).toBe("invalid-json");
    expect(invalid.bodyPreview).toBe("{not json}");
    const binary = await request("/binary");
    expect(binary.bodyKind).toBe("binary");
    expect("body" in binary).toBe(false);
  });

  it("returns HTTP error statuses as ordinary responses", async () => {
    expect((await request("/not-found")).status).toBe(404);
    const failure = await request("/failure");
    expect(failure.status).toBe(500);
    expect(failure.ok).toBe(false);
  });

  it("enforces response limits and timeout", async () => {
    await expect(request("/large", { maxResponseBytes: 700 })).rejects.toMatchObject({ code: "response-too-large" });
    await expect(request("/delay", { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    await expect(request("/stream-delay", { timeoutMs: 30 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("does not follow redirects and filters cross-origin credential locations", async () => {
    const redirect = await request("/redirect");
    expect(redirect.status).toBe(302);
    expect(redirect.headers.location).toBe("/json");

    const external = await request("/external-redirect");
    expect(external.status).toBe(302);
    expect(external.headers.location).toBeUndefined();
  });

  it("enforces request limits, body rules, managed auth, and header policy", async () => {
    await expect(request("/echo", { method: "POST", body: { value: "x".repeat(2_000) } }))
      .rejects.toMatchObject({ code: "request-too-large" });
    await expect(request("/echo", { method: "GET", body: { bad: true } }))
      .rejects.toBeInstanceOf(HttpClientError);
    await expect(request("/echo", { method: "POST", body: {}, bearerToken: "server-secret", headers: { authorization: "Bearer caller" } }))
      .rejects.toMatchObject({ code: "invalid-request" });
    await expect(request("/echo", { headers: { host: "outside.example" } }))
      .rejects.toMatchObject({ code: "invalid-request" });

    const echo = await request("/echo", { method: "POST", body: { value: 1 }, bearerToken: "server-secret" });
    expect(echo.body).toEqual({ body: '{"value":1}', authorization: "Bearer [REDACTED]" });
  });
});
