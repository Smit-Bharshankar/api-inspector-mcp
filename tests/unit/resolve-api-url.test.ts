import { describe, expect, it } from "vitest";
import { resolveApiUrl } from "../../src/utils/resolve-api-url.js";

const base = new URL("https://api.example.test:8443");

describe("resolveApiUrl", () => {
  it("resolves ordinary paths and keeps the configured origin", () => {
    expect(resolveApiUrl(base, "/users").href).toBe("https://api.example.test:8443/users");
    expect(resolveApiUrl(base, "/users/123").pathname).toBe("/users/123");
    expect(resolveApiUrl(base, "/%2e%2e/%2f%2fevil.example").origin).toBe(base.origin);
  });

  it("rejects absolute, authority-relative, and non-absolute paths", () => {
    for (const path of ["https://evil.example", "//evil.example", "\\\\evil.example", "users", ""]) {
      expect(() => resolveApiUrl(base, path)).toThrow();
    }
  });

  it("rejects query strings, fragments, backslashes, and control characters", () => {
    for (const path of ["/users?admin=true", "/users#fragment", "/users\\admin", "/users\nadmin", "/users\u0000admin"]) {
      expect(() => resolveApiUrl(base, path)).toThrow();
    }
  });
});
