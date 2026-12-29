import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/env.js";

describe("loadConfig", () => {
  it("loads HTTP and HTTPS origins with safe defaults", () => {
    const http = loadConfig({ API_BASE_URL: "http://127.0.0.1:3000" });
    expect(http.baseUrl.origin).toBe("http://127.0.0.1:3000");
    http.baseUrl.hostname = "attacker.example";
    expect(http.baseUrl.origin).toBe("http://127.0.0.1:3000");
    expect(http.allowedMethods).toEqual(["GET", "HEAD", "OPTIONS"]);
    expect(http.timeoutMs).toBe(10_000);
    expect(http.healthPath).toBe("/health");

    const https = loadConfig({ API_BASE_URL: "https://api.example.test" });
    expect(https.baseUrl.origin).toBe("https://api.example.test");
  });

  it("requires an origin-only HTTP or HTTPS base URL", () => {
    for (const value of [undefined, "not a url", "ftp://example.test", "https://user:pass@example.test", "https://example.test/api", "https://example.test/?q=1", "https://example.test/#frag"]) {
      expect(() => loadConfig({ API_BASE_URL: value })).toThrow();
    }
  });

  it("normalizes and validates the method allowlist", () => {
    expect(loadConfig({ API_BASE_URL: "http://localhost", API_ALLOWED_METHODS: "get, post,GET" }).allowedMethods)
      .toEqual(["GET", "POST"]);
    expect(() => loadConfig({ API_BASE_URL: "http://localhost", API_ALLOWED_METHODS: "TRACE" })).toThrow(/unsupported method/i);
    expect(() => loadConfig({ API_BASE_URL: "http://localhost", API_ALLOWED_METHODS: "GET,,POST" })).toThrow(/empty method/i);
  });

  it("validates numeric limits without exposing token values", () => {
    expect(() => loadConfig({ API_BASE_URL: "http://localhost", API_TIMEOUT_MS: "99" })).toThrow(/between 100 and 60000/);
    expect(() => loadConfig({ API_BASE_URL: "http://localhost", API_TIMEOUT_MS: "abc" })).toThrow(/API_TIMEOUT_MS/);
    expect(() => loadConfig({ API_BASE_URL: "http://localhost", API_MAX_REQUEST_BYTES: "0" })).toThrow(/API_MAX_REQUEST_BYTES/);
    const config = loadConfig({ API_BASE_URL: "http://localhost", API_BEARER_TOKEN: "never-print-this" });
    expect(config.bearerToken).toBe("never-print-this");
  });

  it("validates the configured health path", () => {
    expect(() => loadConfig({ API_BASE_URL: "http://localhost", API_HEALTH_PATH: "https://elsewhere.test" })).toThrow();
  });
});
