# API Inspector MCP — Product Specification

**Document type:** Product requirements and technical decisions  
**Status:** MVP specification  
**Version:** 1.0  
**Last updated:** 2026-12-29  
**Implementation repository:** `api-inspector-mcp`

> This document is the product source of truth. An implementation agent must follow the scope, constraints, interfaces, and decisions here. The companion `BUILD_PLAN.md` describes the implementation sequence. If the two documents conflict, this product specification takes precedence.

---

## 1. Product overview

### 1.1 Product name

**API Inspector MCP**

### 1.2 One-line description

A lightweight, local Model Context Protocol (MCP) server that lets compatible AI agents inspect, call, validate, compare, and check the health of a developer-configured HTTP API.

### 1.3 Problem

AI agents can reason about API code and documentation, but they cannot reliably test a developer's running API unless they have a safe, structured way to interact with it. Developers also need API results returned in a predictable format that an agent can interpret and use during debugging.

### 1.4 Solution

Expose a small set of well-defined MCP tools around one configured API base URL. The server owns the HTTP execution, validation, response parsing, size/time limits, and safety boundaries. The agent chooses a tool and supplies structured parameters; it does not choose an arbitrary destination URL.

### 1.5 Target users

- Backend and full-stack developers working on REST APIs.
- Developers using MCP-compatible AI coding assistants.
- Developers debugging local, staging, or test APIs.
- AI-agent builders who need a simple example of a useful MCP server.

### 1.6 Primary use cases

1. A developer asks an agent to call `GET /api/users` and summarize the response.
2. An agent sends a test `POST` request to a local API after the operator has explicitly enabled write methods.
3. An agent checks whether an endpoint response matches an expected JSON Schema.
4. An agent compares staging-like and expected JSON payloads supplied to the tool and identifies differences.
5. An agent checks whether the configured API's health endpoint is reachable.
6. An agent generates a curl command for a request without executing that command.

---

## 2. Product goals and non-goals

### 2.1 MVP goals

- Implement a standards-based MCP server using the official TypeScript SDK.
- Use local `stdio` transport; an MCP host launches the server as a child process.
- Configure exactly one API base URL at server startup.
- Expose five useful and clearly named MCP tools.
- Use Node.js built-in Fetch for outbound HTTP requests.
- Validate every tool input with Zod schemas.
- Return compact, structured, model-readable results.
- Enforce method allowlists, URL-origin restrictions, timeouts, and payload limits.
- Have automated unit and integration tests.
- Be straightforward to configure in a local MCP-compatible host.
- Keep runtime dependencies lean and avoid a database, web server, or external service.

### 2.2 Explicit non-goals for MVP

Do not implement these in v1:

- Remote/hosted MCP transport (Streamable HTTP, SSE, or an Express server).
- Multiple configured API environments in one server process.
- Arbitrary user-supplied destination URLs.
- OpenAPI import, endpoint discovery, or endpoint documentation browsing.
- Automatic retries, especially for write requests.
- Automatic mutation workflows or multi-step API test plans.
- Browser automation, scraping, or website crawling.
- OAuth flows, interactive login, or token refresh.
- Cookie jars or persistent sessions.
- Multipart uploads, file downloads, or binary request bodies.
- Database access, Redis, queues, or persistent storage.
- A built-in LLM, model provider, or agent runtime.
- A dashboard or web UI.
- Publishing to npm as a requirement for MVP. Local source/build execution is sufficient initially.

These can be considered later only when there is a demonstrated use case.

---

## 3. Product experience

### 3.1 Operating model

1. The developer configures `API_BASE_URL` and optional credentials/limits in the MCP host configuration or process environment.
2. The MCP host starts the server as a local child process.
3. The server connects over stdio and advertises its tools.
4. The agent calls tools using relative API paths and structured inputs.
5. The server validates input and policy, calls the configured API, normalizes the result, and returns it to the agent.

### 3.2 Architecture overview

```text
┌──────────────────────────────────────────────┐
│ MCP-compatible host / AI agent               │
│ Claude Code, Codex, Cursor, or another host  │
└──────────────────────┬───────────────────────┘
                       │ MCP over stdio
                       ▼
┌──────────────────────────────────────────────┐
│ API Inspector MCP                            │
│                                              │
│  MCP server + tool registration               │
│       │                                      │
│       ▼                                      │
│  Zod input validation                        │
│       │                                      │
│       ▼                                      │
│  Tool handlers                               │
│   ├─ send_request                            │
│   ├─ validate_response                       │
│   ├─ compare_responses                        │
│   ├─ generate_curl                            │
│   └─ check_api_health                         │
│       │                                      │
│       ▼                                      │
│  Services                                    │
│   ├─ Fetch-based HTTP client                 │
│   ├─ JSON Schema validator (Ajv)             │
│   └─ JSON comparison utility                 │
│                                              │
│  Configuration, URL policy, redaction        │
└──────────────────────┬───────────────────────┘
                       │ HTTP(S), configured origin only
                       ▼
             Developer-configured API
```

### 3.3 Design principles

- **Constrained by configuration:** the server, not the model, chooses the destination origin.
- **Read-only by default:** write methods require explicit operator configuration.
- **Predictable output:** tool results use documented JSON shapes and bounded content.
- **Honest reporting:** an HTTP 500 is an HTTP result, not a transport failure; the server must not obscure it.
- **Small dependencies:** use platform APIs when they are sufficient.
- **Testable boundaries:** tools depend on an HTTP-client interface, not directly on global Fetch.
- **No hidden actions:** tools only perform the operation their descriptions advertise.

---

## 4. MVP MCP tools

The server exposes exactly these five tools in v1. Tool names are stable public interfaces; do not rename them without a deliberate version change.

### 4.1 `send_request`

**Purpose:** Send one HTTP request to a path under the configured API base URL and return a normalized response.

**Input**

| Field | Type | Required | Rules |
|---|---|---:|---|
| `method` | enum | Yes | `GET`, `HEAD`, `OPTIONS`, `POST`, `PUT`, `PATCH`, `DELETE` |
| `path` | string | Yes | Absolute path within the configured origin, e.g. `/api/users/42`; no full URL, query string, or fragment |
| `query` | string/number/boolean or arrays of these, keyed by string | No | Appended using URLSearchParams; arrays produce repeated query parameters |
| `headers` | string-to-string map | No | Reject invalid/forbidden header names and values; sensitive values are redacted from diagnostics and output |
| `body` | JSON value | No | JSON-serializable value; encoded as JSON; not allowed for `GET`, `HEAD`, or `OPTIONS` |

**Policy**

- The method must be present in `API_ALLOWED_METHODS`.
- Default allowlist is `GET,HEAD,OPTIONS`.
- `POST`, `PUT`, `PATCH`, and `DELETE` are not allowed unless explicitly added by the operator.
- Write methods must never be retried automatically.
- Use the configured timeout and request/response size limits.
- Do not automatically follow redirects. Return the redirect status and safe `Location` information only if it remains useful and does not expose credentials.
- Never include request credentials in logs or tool output.

**Normalized successful HTTP exchange**

An HTTP response of any status, including 4xx and 5xx, is a successful exchange and must be returned as data, not marked as an MCP tool execution error.

```json
{
  "request": {
    "method": "GET",
    "path": "/api/users/42"
  },
  "response": {
    "status": 200,
    "statusText": "OK",
    "ok": true,
    "durationMs": 84,
    "contentType": "application/json",
    "bodyKind": "json",
    "body": {
      "id": 42,
      "name": "Example User"
    },
    "headers": {
      "content-type": "application/json"
    }
  }
}
```

`headers` must be a small allowlisted subset of non-sensitive response headers, not every response header. Never return `set-cookie`, authentication headers, or other sensitive headers.

**Body handling**

- JSON content types: parse and return JSON.
- Text content types: return text, subject to the response byte limit.
- Empty response: set `bodyKind` to `empty` and omit `body` or return `null` consistently.
- Invalid JSON with a JSON content type: set `bodyKind` to `invalid-json`; return a bounded text preview and a parse warning.
- Binary/unsupported content types: do not return raw bytes; return metadata such as `bodyKind: "binary"`, content type, and byte count.
- If the response exceeds `API_MAX_RESPONSE_BYTES`, cancel reading and return a clear tool error. Do not silently truncate JSON and present it as complete.

**Execution errors**

DNS failures, connection failures, timeouts, invalid local input, policy rejections, and oversized responses are tool execution errors (`isError: true`) with safe, actionable messages. Never include secret values or stack traces in model-facing output.

### 4.2 `validate_response`

**Purpose:** Validate a caller-supplied JSON value against a caller-supplied JSON Schema.

**Input**

| Field | Type | Required | Rules |
|---|---|---:|---|
| `data` | JSON value | Yes | The actual response/body to validate |
| `schema` | JSON object | Yes | JSON Schema Draft-07 for MVP; local `$ref` references may be supported |

**Behavior**

- Use Ajv with strict schema validation and all validation errors enabled.
- Do not fetch remote `$ref` values or load external schemas from URLs.
- Normalize errors into `instancePath`, `keyword`, `message`, and relevant safe `params`.
- Return `valid: true` with an empty errors array when valid.
- Return `valid: false` with errors when invalid. Invalid user data is not an MCP execution failure.
- Reject malformed or unsupported schemas with a safe tool error.

**Example result**

```json
{
  "valid": false,
  "errors": [
    {
      "instancePath": "/email",
      "keyword": "type",
      "message": "must be string",
      "params": { "type": "string" }
    }
  ]
}
```

### 4.3 `compare_responses`

**Purpose:** Compare two JSON values and report structural differences.

**Input**

| Field | Type | Required | Rules |
|---|---|---:|---|
| `before` | JSON value | Yes | Baseline value |
| `after` | JSON value | Yes | New value |
| `maxDifferences` | integer | No | Default 100; allowed range 1–500 |

**Behavior**

- Compare objects recursively.
- Compare arrays by index; document this explicitly because reordering may appear as multiple changes.
- Report added, removed, and changed values.
- Use JSON Pointer-style paths (RFC 6901 escaping) for field locations.
- Treat a type change at a node as a change at that node rather than recursively diffing incompatible types.
- Stop after `maxDifferences`; return `truncated: true` when additional differences may exist.
- Do not mutate either input.

**Example result**

```json
{
  "equal": false,
  "differenceCount": 2,
  "truncated": false,
  "differences": [
    {
      "type": "changed",
      "path": "/user/status",
      "before": "pending",
      "after": "active"
    },
    {
      "type": "added",
      "path": "/user/email",
      "after": "user@example.com"
    }
  ]
}
```

### 4.4 `generate_curl`

**Purpose:** Generate a copyable POSIX shell curl command for a request configuration without executing it.

**Input:** same request description fields as `send_request` (`method`, `path`, optional `query`, `headers`, and JSON `body`).

**Behavior**

- Use the configured base URL and the same path/origin/method validation policy as `send_request`.
- Output a POSIX `sh`/Bash-compatible command with safe shell quoting.
- Never execute the generated command.
- Replace sensitive header values with explicit placeholders such as `<REDACTED>`; do not embed `API_BEARER_TOKEN` or other secrets.
- Make clear that a redacted command must be populated by the user before use.
- Do not output a shell command if safe quoting cannot be guaranteed.

### 4.5 `check_api_health`

**Purpose:** Check the configured API's health route using a single GET request.

**Input:** no arguments in MVP.

**Configuration:** `API_HEALTH_PATH`, default `/health`.

**Result**

```json
{
  "reachable": true,
  "healthy": true,
  "status": 200,
  "durationMs": 37,
  "path": "/health"
}
```

- `reachable` means an HTTP response was received, regardless of status.
- `healthy` means the response status is 2xx.
- A 404 or 500 therefore means reachable but not healthy.
- A timeout/DNS/connection failure means unreachable and is reported as a tool execution error with safe detail.
- No retries.

---

## 5. Configuration contract

Configuration is read once at process startup and validated before the MCP server begins serving tools.

| Variable | Required | Default | Description |
|---|---:|---|---|
| `API_BASE_URL` | Yes | — | Origin of the target API, e.g. `http://127.0.0.1:3000` |
| `API_ALLOWED_METHODS` | No | `GET,HEAD,OPTIONS` | Comma-separated method allowlist; write methods must be explicitly enabled |
| `API_TIMEOUT_MS` | No | `10000` | Per-request timeout; valid range 100–60000 ms |
| `API_MAX_REQUEST_BYTES` | No | `262144` | Maximum JSON request body size; valid range 1–16777216 bytes; 256 KiB default |
| `API_MAX_RESPONSE_BYTES` | No | `1048576` | Maximum response body bytes; valid range 1–67108864 bytes; 1 MiB default |
| `API_HEALTH_PATH` | No | `/health` | Path used by `check_api_health` |
| `API_BEARER_TOKEN` | No | unset | Optional server-side bearer token injected into requests |

Configuration rules:

- `API_BASE_URL` must be an absolute `http:` or `https:` URL.
- It must contain no username, password, query string, or fragment.
- MVP configuration uses an origin only (scheme, host, optional port, and `/` path); API paths are supplied separately.
- `http://127.0.0.1` and `http://localhost` are allowed for local development.
- HTTPS certificate verification remains enabled. Do not add an insecure TLS bypass.
- Invalid environment configuration must fail startup with a human-readable message written to stderr.
- Never print `API_BEARER_TOKEN` or other secret values.

`.env.example` may contain placeholders. `.env` must be ignored by Git. For MCP host configuration, environment variables are normally provided by the host's server configuration; a `.env` file is primarily a local development convenience.

---

## 6. Security and safety requirements

This server gives an AI agent the ability to issue network requests. Security controls are product requirements, not optional polish.

### 6.1 Destination and SSRF boundary

- The model may provide only a relative API path, never a full URL.
- Reject absolute URLs, protocol-relative paths (`//host/path`), backslashes, fragments, and path values that attempt to change authority.
- Resolve the path against the configured base URL and assert the final origin exactly matches the configured origin.
- Do not automatically follow redirects. A redirect may point outside the configured origin; return the 3xx response without following it.
- The configured base URL is trusted operator configuration. Do not accept it as a tool argument.
- This is a single-origin boundary, not a general-purpose SSRF firewall. Operators must configure only APIs they are authorized to test.

### 6.2 Method safety

- Default methods: `GET`, `HEAD`, `OPTIONS`.
- Mutating methods: `POST`, `PUT`, `PATCH`, `DELETE`; disabled unless explicitly added to `API_ALLOWED_METHODS`.
- Never automatically retry a mutating request.
- Do not infer that a request is safe merely because the agent describes it as a test.
- The tool description must clearly warn that enabled write methods can change data.

### 6.3 Time and size bounds

- Every request has an abort timeout.
- Enforce request body size before sending.
- Enforce response byte limit while reading the response stream, not only after buffering the full body.
- Bound text previews, error messages, and JSON diff output.
- Cancel the response stream if the limit is exceeded.

### 6.4 Secret and header handling

- Never log request or response bodies by default.
- Never log authorization values, cookies, API keys, or bearer tokens.
- Redact at least `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, and `api-key` (case-insensitive).
- If `API_BEARER_TOKEN` is configured, inject it server-side and do not return it to the model.
- Prevent callers from overriding server-managed authentication headers when `API_BEARER_TOKEN` is configured.
- Reject hop-by-hop or transport-controlled request headers such as `host`, `content-length`, `connection`, `transfer-encoding`, and `upgrade`.
- Do not expose raw stack traces in tool results.

### 6.5 Transport and logs

- Use stdio transport only in MVP.
- stdout is reserved exclusively for MCP protocol messages. All diagnostics go to stderr.
- Do not write non-protocol output to stdout, including startup banners or `console.log` output.
- Do not add telemetry or phone-home behavior.

### 6.6 Schema validation safety

- Ajv must not resolve remote `$ref` URLs.
- Accept JSON data only; do not evaluate code or execute expressions from a schema.
- No user-provided plugins or custom format implementations in MVP.

---

## 7. Technical decisions (decision record)

| Decision | Chosen approach | Reason | Revisit when |
|---|---|---|---|
| Language | TypeScript | Existing project skills; useful static contracts for tool inputs and services | No planned revisit |
| Runtime | Node.js 20+ | Supported by current MCP SDK v2 getting-started guide; built-in Fetch and modern APIs | SDK/runtime support changes |
| MCP SDK | `@modelcontextprotocol/server` v2 | Current official split-package server SDK | Official SDK changes materially |
| Transport | stdio | Local host launches and manages process; no server deployment needed | Remote multi-client use is required |
| HTTP implementation | Node.js built-in Fetch | No Axios dependency required for the current feature set; AbortSignal supports timeout/cancellation | Need proven interceptors, adapters, or advanced HTTP behavior |
| HTTP abstraction | Small `HttpClient` interface + Fetch implementation | Keeps tools testable and permits later implementation replacement | A second real implementation is required |
| Input validation | Zod v4 | SDK v2 accepts Standard Schema-compatible validators and derives tool schema from the Zod input schema | SDK schema integration changes |
| Response schema validation | Ajv | Dedicated JSON Schema validation; separate from tool argument validation | Need different JSON Schema draft/features |
| Tests | Vitest + local Node HTTP test server | Fast, repeatable tests without external network dependence | No planned revisit |
| Test runner support | Vite as a development-only Vitest peer dependency | The selected current Vitest release requires Vite to run and load its config | Revisit when Vitest removes the peer requirement |
| Environment config | `process.env`; Node `--env-file` for local development | No runtime dotenv dependency required | Need richer config sources |
| Storage | None | No state is needed for MVP | A concrete persistence requirement appears |

### 7.1 Axios versus Fetch rationale

Use built-in Fetch for MVP. Axios provides interceptors, convenient defaults, automatic non-2xx rejection, and a familiar configuration surface, but this server only needs a controlled request lifecycle, timeout/cancellation, JSON/text response handling, and normalized errors. Fetch is already available in supported Node.js versions and avoids an additional runtime dependency. Implement the `HttpClient` interface so a future Axios implementation remains possible without changing tool handlers. Do not add Axios speculatively.

### 7.2 Dependency policy

Runtime dependencies should be limited to:

- `@modelcontextprotocol/server` — official MCP server SDK.
- `zod` v4 — tool input schemas.
- `ajv` — JSON Schema response validation.

Development dependencies should include:

- `typescript` (v6 or newer, compatible with the selected SDK release).
- `tsx` — TypeScript execution in development.
- `@types/node` — Node type definitions.
- `vitest` — automated tests.
- `@modelcontextprotocol/client` — optional development-only dependency for MCP protocol integration tests; do not include it as a runtime dependency.

Do not add Axios, Express, dotenv, a database client, Redis, or a logging framework for MVP.

---

## 8. Error model and result semantics

There are two distinct classes of outcomes:

1. **HTTP exchange completed:** return the status and response as ordinary tool data, including 400, 401, 403, 404, 429, and 500. These statuses are often the information the agent needs to debug a problem.
2. **Tool could not safely complete:** return an MCP tool error (`isError: true`) for invalid input, disallowed method, invalid path, timeout, DNS/connection failure, response too large, or internal processing failure.

Model-facing error messages must:

- State what failed.
- Include safe context such as the method and relative path where appropriate.
- Suggest a next action when useful.
- Exclude secrets, raw stack traces, and unbounded response text.

Do not silently convert an HTTP 500 into an MCP execution error. Do not present network failures as HTTP status codes.

---

## 9. Non-functional requirements

| Area | Requirement |
|---|---|
| Installation | A developer can install dependencies and build with documented commands |
| Startup | Invalid configuration fails fast; valid configuration connects over stdio |
| Reliability | Each tool handles invalid input and expected network errors without crashing the server |
| Performance | No unnecessary database, framework, or network round trip; HTTP calls are bounded by timeout |
| Security | Destination origin, allowed methods, secrets, redirect behavior, and payload sizes are controlled |
| Maintainability | Tool handlers are separated from HTTP and validation services |
| Testability | Core behavior can be tested without an AI model or external API |
| Documentation | README covers purpose, installation, configuration, tools, safety, and host setup |

---

## 10. MVP acceptance criteria

The MVP is accepted when all of the following are true:

- [x] The server starts using the official MCP TypeScript SDK v2 over stdio.
- [x] The server exposes exactly the five v1 tools named in this document.
- [x] An MCP client/Inspector can list the tools and call each tool.
- [x] `send_request` supports the documented methods and request fields.
- [x] Only configured methods are accepted; writes are disabled by default.
- [x] The server cannot be directed to a different origin through tool input.
- [x] Cross-origin redirects are not automatically followed.
- [x] Timeouts and request/response byte limits are enforced.
- [x] JSON, text, empty, invalid-JSON, and binary response cases are normalized safely.
- [x] Sensitive headers and configured bearer token are not exposed in tool output or logs.
- [x] `validate_response` validates JSON values against JSON Schema Draft-07 and reports normalized errors.
- [x] `compare_responses` reports added, removed, and changed fields with capped output.
- [x] `generate_curl` safely quotes values, redacts secrets, and does not execute commands.
- [x] `check_api_health` distinguishes reachability from health status.
- [x] Unit and local integration tests pass.
- [x] TypeScript type-check and production build pass.
- [x] README and `.env.example` are present; secrets are excluded from version control.

---

## 11. Post-MVP roadmap (not commitments)

Potential later improvements, ordered by likely value:

1. **OpenAPI support:** load a local or configured OpenAPI document; inspect operations, schemas, parameters, and expected responses.
2. **Multiple named environments:** explicitly configured local/staging environments, still selected from a fixed allowlist rather than arbitrary URLs.
3. **Request collections:** run a small declarative set of repeatable API checks with clear per-step results.
4. **More auth mechanisms:** API key header configuration and safe OAuth integration if a real use case requires them.
5. **Remote transport:** Streamable HTTP only when a remote deployment and authentication model are justified.
6. **Package distribution:** npm publishing with versioning and installation guide after local usage is stable.

Do not build roadmap items during MVP unless the product owner explicitly changes the scope.

---

## 12. Official references

Use official documentation as the source of truth when implementing SDK details. Re-check current versions and APIs at implementation time; do not blindly copy examples from older v1 tutorials.

- [MCP TypeScript SDK v2 — first server](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server.html)
- [MCP TypeScript SDK v2 — package layout and imports](https://ts.sdk.modelcontextprotocol.io/v2/get-started/packages)
- [MCP TypeScript SDK v2 — tools](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html)
- [MCP TypeScript SDK v2 — stdio transport](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio.html)
- [MCP TypeScript SDK — official GitHub repository](https://github.com/modelcontextprotocol/typescript-sdk)
- [Agent Skills specification](https://agentskills.io/specification) — relevant to the separate Skills projects, not an MCP server requirement.
- [Node.js Fetch documentation](https://nodejs.org/api/globals.html#fetch)
- [Node.js CLI documentation (`--env-file`)](https://nodejs.org/api/cli.html#--env-fileconfig)
- [Ajv documentation](https://ajv.js.org/)
- [Zod documentation](https://zod.dev/)

---

## 13. Glossary

- **MCP:** Model Context Protocol, a standard protocol for AI applications to discover and call tools and access context.
- **MCP host/client:** The application that launches or connects to the MCP server and exposes its tools to an agent.
- **stdio:** Local transport using the child process's standard input and output streams.
- **Tool:** A function exposed by an MCP server for an agent to invoke.
- **Configured origin:** The scheme, host, and port defined by `API_BASE_URL`.
- **Write method:** An HTTP method that may mutate server state; in this product, POST, PUT, PATCH, and DELETE.
- **Tool execution error:** A failure to execute the requested tool safely or successfully; distinct from an HTTP response with a 4xx/5xx status.
