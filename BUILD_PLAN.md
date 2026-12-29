# API Inspector MCP — Build Plan and AI Implementation Instructions

**Document type:** Engineering execution plan  
**Status:** Ready for implementation  
**Version:** 1.0  
**Last updated:** 2026-12-29

> Read `PRODUCT.md` before implementing anything. `PRODUCT.md` defines what must be built and the decisions that must not be changed casually. This file defines how to build it. Do not implement the separate API Debugging or Code Review Skills as part of this repository; this build is for the MCP server only.

---

## 0. Instructions for an AI coding agent

You are implementing `api-inspector-mcp`, a local stdio MCP server for testing a developer-configured HTTP API.

### Source-of-truth rules

1. Read `PRODUCT.md` completely before editing files.
2. Treat `PRODUCT.md` as the authoritative product specification.
3. Follow the milestones in this plan in order. Do not generate the whole application in one unreviewed pass.
4. Do not add unapproved features, dependencies, transports, or services.
5. Do not change a product decision (for example, Fetch vs Axios, stdio vs HTTP, default write-method policy, tool names, or response semantics) without explaining the trade-off and recording the change in both documents.
6. Verify MCP SDK imports and API signatures against the current official v2 docs installed in the project. Do not copy v1 examples.
7. Use strict TypeScript and keep tool handlers thin.
8. Add or update tests with every behavior change.
9. Never make external network calls in automated tests. Use a local HTTP server bound to `127.0.0.1` on an ephemeral port.
10. Do not write protocol/debug output to stdout. MCP protocol traffic owns stdout; diagnostics go to stderr.
11. Never place real secrets in source, tests, examples, screenshots, logs, or committed configuration.
12. After each milestone, run the relevant tests, type-check, and build before moving forward.

### Expected working style

- Inspect the repository before assuming it is empty.
- Make the smallest coherent change for each task.
- Prefer readable, explicit code over clever abstractions.
- Do not over-engineer dependency injection, plugin systems, retries, or configuration layers.
- If a requirement is ambiguous, first use this plan and `PRODUCT.md` to resolve it. Ask the product owner only when implementation cannot safely proceed without a decision.
- At completion, report what works, what was tested, known limitations, and exact commands to run it.

---

## 1. Technology baseline

### Runtime and SDK

- Node.js: `>=20`.
- TypeScript: `>=6.0`, compatible with the installed MCP SDK release.
- Official MCP TypeScript SDK v2 package: `@modelcontextprotocol/server`.
- Server import: `McpServer` from `@modelcontextprotocol/server`.
- stdio import: `serveStdio` from `@modelcontextprotocol/server/stdio`.
- Zod: v4; import using `zod/v4` as demonstrated by the SDK v2 documentation.
- Transport: stdio only.

The current official SDK v2 first-server guide uses Node.js 20+, `@modelcontextprotocol/server`, `zod/v4`, and `serveStdio`. SDK v2 has split packages; do not use the older v1 import path `@modelcontextprotocol/sdk` for a new implementation.

### Runtime dependencies

```bash
npm install @modelcontextprotocol/server zod ajv
```

### Development dependencies

```bash
npm install -D typescript tsx @types/node vitest vite @modelcontextprotocol/client
```

`@modelcontextprotocol/client` is only for automated protocol integration tests if needed. It must remain a development dependency. MCP Inspector may be invoked with `npx` during manual testing; it does not need to be a runtime dependency.

The selected Vitest release requires Vite as a non-optional peer dependency. Keep Vite development-only; it is used by the test runner and `vitest.config.ts`.

### Deliberately excluded dependencies

Do not install Axios, Express, Fastify, Hono, dotenv, Pino/Winston, a database client, Redis, or an ORM for MVP.

- Use Node.js built-in Fetch for HTTP.
- Use `process.env` for configuration.
- For local development, Node's `--env-file` flag can load `.env` without a runtime dotenv dependency.
- Use stderr for concise diagnostic logs; do not add a logging framework unless a concrete requirement emerges.

---

## 2. Repository layout

Use this structure unless the existing repository already has an equally clear convention:

```text
api-inspector-mcp/
├── src/
│   ├── index.ts                    # Process entry point; starts stdio server
│   ├── server.ts                   # Creates MCP server and registers tools
│   ├── config/
│   │   └── env.ts                  # Parse and validate environment once
│   ├── domain/
│   │   └── http-types.ts           # Shared request/response types
│   ├── tools/
│   │   ├── register-tools.ts       # Registers all five tools
│   │   ├── send-request.ts
│   │   ├── validate-response.ts
│   │   ├── compare-responses.ts
│   │   ├── generate-curl.ts
│   │   └── check-api-health.ts
│   ├── services/
│   │   ├── http-client.ts          # HttpClient interface
│   │   ├── fetch-http-client.ts    # Node Fetch implementation
│   │   ├── response-parser.ts      # Bounded response parsing
│   │   ├── response-validator.ts   # Ajv wrapper
│   │   └── json-diff.ts            # Bounded structural comparison
│   └── utils/
│       ├── resolve-api-url.ts      # Relative path and origin enforcement
│       ├── redact-secrets.ts       # Header/secret redaction
│       └── shell-escape.ts         # POSIX shell quoting for curl output
├── tests/
│   ├── unit/
│   │   ├── env.test.ts
│   │   ├── resolve-api-url.test.ts
│   │   ├── response-parser.test.ts
│   │   ├── response-validator.test.ts
│   │   ├── json-diff.test.ts
│   │   └── shell-escape.test.ts
│   ├── integration/
│   │   ├── mock-api.ts              # Local Node HTTP server fixture
│   │   ├── http-client.test.ts
│   │   └── mcp-server.test.ts       # Optional MCP client + stdio test
│   └── fixtures/
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── tsconfig.json
├── vitest.config.ts
├── PRODUCT.md
├── BUILD_PLAN.md
└── README.md
```

Keep the project compact. If a utility is only used once and does not clarify a meaningful boundary, it does not need its own file.

---

## 3. Project bootstrap

### 3.1 Initialize and install

```bash
mkdir api-inspector-mcp
cd api-inspector-mcp
npm init -y
npm install @modelcontextprotocol/server zod ajv
npm install -D typescript tsx @types/node vitest @modelcontextprotocol/client
```

Use npm and commit `package-lock.json` for reproducible installs. Do not hand-write exact dependency versions; install the current compatible release, inspect the resolved versions, and keep the lockfile.

### 3.2 package.json requirements

Set:

- `"type": "module"`
- `"engines": { "node": ">=20" }`
- package name `api-inspector-mcp`
- version initially `0.1.0`

Recommended scripts (adjust only if the current Node/tsx versions require a documented alternative):

```json
{
  "scripts": {
    "dev": "node --env-file=.env --import tsx src/index.ts",
    "build": "tsc",
    "start": "node dist/index.js",
    "start:env": "node --env-file=.env dist/index.js",
    "typecheck": "tsc --noEmit",
    "test": "npm run build && vitest run",
    "test:watch": "vitest",
    "inspect": "npx @modelcontextprotocol/inspector node dist/index.js"
  }
}
```

The normal `start` command expects the MCP host to provide environment variables, as local MCP hosts commonly do. `start:env` is for manual development when `.env` exists. Never require `.env` for a host that injects environment variables.

### 3.3 TypeScript configuration

Use ESM-compatible NodeNext configuration, strict mode, declaration/source-map output, and Node types. Example starting point:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rootDir": "src",
    "outDir": "dist",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "declaration": true,
    "sourceMap": true,
    "noEmitOnError": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist", "tests"]
}
```

If using TypeScript 6+, explicitly include `"types": ["node"]`; current SDK declarations reference Node types.

### 3.4 .gitignore

At minimum:

```gitignore
node_modules/
dist/
.env
.env.*
!.env.example
coverage/
*.log
```

### 3.5 .env.example

```dotenv
API_BASE_URL=http://127.0.0.1:3000
API_ALLOWED_METHODS=GET,HEAD,OPTIONS
API_TIMEOUT_MS=10000
API_MAX_REQUEST_BYTES=262144
API_MAX_RESPONSE_BYTES=1048576
API_HEALTH_PATH=/health
API_BEARER_TOKEN=
```

---

## 4. Implementation milestones

Do not skip milestone gates. The time estimates are planning estimates, not deadlines. A correct and demonstrable implementation is more important than forcing completion into three calendar days.

### Milestone 0 — Repository and SDK verification

**Estimate:** 30–60 minutes

Tasks:

1. Inspect existing files and Git status.
2. Read the current official MCP SDK v2 first-server, tools, and stdio docs.
3. Initialize the project and install dependencies.
4. Confirm the installed Node, TypeScript, MCP SDK, Zod, and Ajv versions.
5. Add package scripts, TypeScript config, `.gitignore`, and `.env.example`.

Acceptance:

- `npm install` succeeds.
- `npm run typecheck` succeeds with a minimal source file.
- `npm run build` succeeds.
- Runtime package uses ESM.

### Milestone 1 — Configuration and URL safety

**Estimate:** 2–3 hours

Implement `src/config/env.ts` and `src/utils/resolve-api-url.ts`.

Configuration requirements:

- `API_BASE_URL` is required.
- Validate protocol (`http:` or `https:`), host, and absence of credentials/query/fragment.
- Require origin-only base URL for MVP.
- Parse numeric values and enforce documented ranges.
- Use `API_TIMEOUT_MS` range 100–60000, `API_MAX_REQUEST_BYTES` range 1–16777216, and `API_MAX_RESPONSE_BYTES` range 1–67108864.
- Parse the comma-separated method allowlist, normalize to uppercase, reject unknown methods, and default to `GET,HEAD,OPTIONS`.
- Validate `API_HEALTH_PATH` using the same relative-path policy.
- Do not include secret values in parse errors.
- Export a typed immutable configuration object.

URL resolver requirements:

- Input is a path, not a full URL.
- Require a leading `/`.
- Reject empty paths, absolute URLs, `//` authority-relative paths, backslashes, fragments, and control characters.
- Resolve against the configured base URL.
- Assert `resolved.origin === configuredBase.origin`.
- Do not accept a query string in `path`; query parameters are a separate input field.
- Test encoded and unusual paths to confirm they cannot change scheme, host, or port.

Tests:

- Valid HTTP and HTTPS base URLs.
- Missing/malformed base URL.
- Unsupported protocol, credentials, query, and fragment in base URL.
- Valid `/users` and `/users/123` paths.
- Reject `https://evil.example`, `//evil.example`, `\\evil.example`, `users`, and `/users#fragment`.
- Reject malformed and control-character paths.
- Verify the resolved URL retains the configured origin.
- Verify invalid methods and numeric limits fail configuration.

Acceptance:

- Config is validated before serving starts.
- URL tests pass without network access.
- Tool input cannot select an arbitrary host.

### Milestone 2 — HTTP client abstraction and Fetch implementation

**Estimate:** 3–5 hours

Implement `HttpClient` and `FetchHttpClient`.

Suggested interface (refine types as needed):

```ts
export interface HttpRequestOptions {
  method: HttpMethod;
  url: URL;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
  maxRequestBytes: number;
  maxResponseBytes: number;
  bearerToken?: string;
}

export interface NormalizedHttpResponse {
  status: number;
  statusText: string;
  ok: boolean;
  durationMs: number;
  contentType: string | null;
  bodyKind: "json" | "text" | "empty" | "invalid-json" | "binary";
  body?: unknown;
  bodyPreview?: string;
  responseBytes: number;
  headers: Record<string, string>;
}

export interface HttpClient {
  request(options: HttpRequestOptions): Promise<NormalizedHttpResponse>;
}
```

Implementation requirements:

1. Use the global Node.js Fetch API. Do not add Axios.
2. Use `AbortSignal.timeout()` or an equivalent abort controller for bounded request duration.
3. Serialize JSON request bodies once and enforce `API_MAX_REQUEST_BYTES` before the request is sent.
4. Set `Content-Type: application/json` when a JSON body is supplied and no explicit compatible value exists.
5. Do not send a body for GET, HEAD, or OPTIONS.
6. Use `redirect: "manual"`; do not follow redirects automatically.
7. Inject `API_BEARER_TOKEN` server-side when configured. Do not return it to the caller/model.
8. Reject/ignore prohibited transport-managed headers (`host`, `content-length`, `connection`, `transfer-encoding`, `upgrade`, etc.). Prefer an explicit allow/deny policy over a broad unreviewed list.
9. Enforce response byte limits while reading the response stream. Cancel the stream if the limit is exceeded.
10. Parse JSON only for JSON media types; parse text for text media types; do not return binary bytes.
11. Handle an empty body and invalid JSON without crashing.
12. Return a safe subset of response headers only.
13. Measure duration with a monotonic timer (`performance.now()` or equivalent).
14. Do not retry requests.
15. Convert known network errors/timeouts into typed safe errors; do not leak raw stack traces to tool callers.

Testing:

Use a local Node `http.createServer` fixture bound to `127.0.0.1` on an ephemeral port. Include routes for JSON, text, empty response, invalid JSON, binary content, 4xx, 5xx, delayed response, oversized response, redirect, and request-body echo.

Acceptance:

- HTTP client unit/integration tests cover each response class.
- Request and response limits are enforced.
- Timeout cancels an in-flight request.
- Redirects are returned but not followed.
- A 500 response is returned as an HTTP result, not thrown as a transport failure.

### Milestone 3 — MCP server and `send_request`

**Estimate:** 2–3 hours

Implement `src/server.ts`, `src/index.ts`, and the first tool.

SDK v2 starting pattern:

```ts
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
```

Use `McpServer`, register tools with `registerTool`, and start using the documented `serveStdio` API. Verify the exact factory and lifecycle signature against the installed SDK release; do not assume a v1 transport pattern.

`send_request` schema and behavior must match `PRODUCT.md` exactly.

Implementation boundaries:

- Tool handler validates/normalizes input, resolves the path, checks method allowlist, calls `HttpClient`, and formats an MCP result.
- Tool handler must not implement raw Fetch logic.
- Return JSON as a text content block for broad client compatibility. Keep the serialized result bounded and machine-readable.
- For HTTP responses including 4xx/5xx, return ordinary result data (`isError` omitted/false).
- For local execution failures, return an MCP tool error (`isError: true`).
- Never print to stdout. Diagnostics only via stderr.

Acceptance:

- MCP Inspector can start the server and list `send_request`.
- An Inspector call reaches the local mock API.
- Tool output distinguishes HTTP response from execution error.

### Milestone 4 — Remaining four tools

**Estimate:** 3–4 hours

Implement one tool at a time, with tests.

#### 4A. `validate_response`

- Use Ajv.
- Support JSON Schema Draft-07 for MVP.
- Use strict validation and collect all errors.
- No remote `$ref` loading.
- Normalize Ajv errors to the response shape in `PRODUCT.md`.
- `valid: false` is a normal validation result, not an MCP error.
- Invalid schema is a safe tool execution error.

#### 4B. `compare_responses`

- Recursive JSON comparison.
- Objects: identify added and removed keys and recursively compare common keys.
- Arrays: compare by numeric index; document index semantics.
- Primitive/type mismatch: report a changed value at current path.
- Use JSON Pointer escaping (`~` → `~0`, `/` → `~1`).
- Enforce `maxDifferences` range/default and stop work when possible after the limit.
- Do not mutate inputs.

#### 4C. `generate_curl`

- Reuse path, method, query, header, and body validation where possible.
- Generate a POSIX shell command only.
- Implement and test single-quote escaping correctly.
- Redact all sensitive values in generated output.
- Do not execute the generated command.
- Reject values that cannot be represented safely.

#### 4D. `check_api_health`

- GET the configured `API_HEALTH_PATH` using the same HTTP client and limits.
- No arguments in v1.
- `reachable` is true when an HTTP response is received.
- `healthy` is true for 2xx only.
- 4xx/5xx is reachable but unhealthy.
- Connection and timeout failures are tool execution errors.

Acceptance:

- Each tool appears in MCP Inspector.
- Every tool has success, invalid-input, and edge-case tests.
- Output shapes match `PRODUCT.md`.

### Milestone 5 — Security hardening and regression tests

**Estimate:** 2–4 hours

Review the complete codebase against Section 6 of `PRODUCT.md`.

Checklist:

- [x] Only the configured origin can be reached.
- [x] Redirects are manual and not followed.
- [x] Writes are disabled by default.
- [x] No automatic retries.
- [x] Request body size is bounded.
- [x] Response stream size is bounded during reading.
- [x] Timeouts abort requests.
- [x] Sensitive request/response headers are redacted.
- [x] Configured bearer token is never emitted.
- [x] Prohibited headers are rejected.
- [x] Binary response bodies are not returned as raw data.
- [x] Error messages contain no stack trace or secret.
- [x] stdout contains protocol data only.
- [x] No telemetry or unexpected outbound requests exist.

Add regression tests for every discovered issue.

### Milestone 6 — MCP integration and developer experience

**Estimate:** 1–3 hours

- Run `npm run build`, `npm run typecheck`, and `npm test`.
- Run MCP Inspector using the built server.
- Test all five tools against the local mock API.
- If using the MCP client SDK in tests, verify initialize, list-tools, and call-tool behavior over stdio.
- Verify startup with missing config gives a useful stderr error and non-zero exit.
- Verify startup with valid config waits for the MCP host and does not emit a banner to stdout.
- Write README with setup, configuration, tools, security notes, examples, and client configuration.
- Ensure `.env` is ignored and `.env.example` is committed.

Acceptance:

- A new developer can clone, install, build, configure, and connect the server by following the README.
- All five tools can be called via MCP Inspector.

---

## 5. Detailed testing matrix

### 5.1 Configuration and URL tests

| Scenario | Expected behavior |
|---|---|
| `API_BASE_URL` missing | Fail startup safely |
| Base URL is HTTP or HTTPS origin | Accept |
| Base URL is FTP | Reject |
| Base URL includes user/password | Reject |
| Base URL includes query/fragment/path prefix | Reject for MVP |
| `/users` | Accept |
| `https://other.example/users` | Reject |
| `//other.example/users` | Reject |
| `\\other.example` | Reject |
| Empty or malformed path | Reject |
| Encoded path attempts to change origin | Reject or remain on configured origin; add regression test |

### 5.2 HTTP client tests

| Scenario | Expected behavior |
|---|---|
| JSON 200 | Parse JSON and return metadata |
| Text 200 | Return text |
| Empty 204 | Return `bodyKind: empty` |
| Invalid JSON with JSON content type | Return parse warning and bounded preview |
| Binary response | Return metadata, no raw bytes |
| HTTP 400 / 500 | Return ordinary HTTP result |
| Delayed response | Abort at timeout |
| Oversized response | Cancel and return tool execution error |
| Redirect to same/cross origin | Do not follow automatically |
| Configured bearer token | Sent to target, never returned/logged |
| Mutating method not allowlisted | Block before network call |
| Body for GET/HEAD/OPTIONS | Reject before network call |
| Prohibited header | Reject before network call |

### 5.3 Tool tests

| Tool | Essential cases |
|---|---|
| `send_request` | Each method policy, query, headers, JSON body, 4xx/5xx, timeout, size limit |
| `validate_response` | Valid, missing required field, wrong type, nested error, invalid schema, local `$ref`, no remote `$ref` |
| `compare_responses` | Equal JSON, added key, removed key, changed value, nested array, type change, pointer escaping, max differences |
| `generate_curl` | GET, query, header, JSON body, shell metacharacters, quote escaping, secret redaction, invalid path |
| `check_api_health` | 2xx healthy, 404 reachable/unhealthy, 500 reachable/unhealthy, timeout unreachable |

### 5.4 Protocol tests

- Server initializes using stdio.
- Tool list contains exactly the five documented names.
- Valid tool call returns expected content.
- Invalid input is rejected safely.
- Server remains alive after a tool-level error.
- stdout is not contaminated by logs.

---

## 6. Suggested implementation details

These are implementation guidelines, not a reason to add abstractions beyond what is useful.

### 6.1 Configuration shape

Prefer one immutable object returned by `loadConfig()`:

```ts
interface AppConfig {
  baseUrl: URL;
  allowedMethods: ReadonlySet<HttpMethod>;
  timeoutMs: number;
  maxRequestBytes: number;
  maxResponseBytes: number;
  healthPath: string;
  bearerToken?: string;
}
```

Avoid reading `process.env` inside tool handlers. Parse once at startup and pass the typed config to the server/tool registration layer.

### 6.2 HTTP method model

```ts
type HttpMethod =
  | "GET"
  | "HEAD"
  | "OPTIONS"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE";
```

Use one shared schema/type so the method list does not drift between config, tools, curl generation, and tests.

### 6.3 Query parameters

Represent query as a record where values are string/number/boolean or arrays of these. Convert values with `String(value)` and append arrays as repeated query keys. Do not accept arbitrary nested objects as query values.

### 6.4 Request headers

- Use `Headers` or an equivalent normalized representation.
- Validate header names/values before passing to Fetch.
- Reject hop-by-hop headers and `Host`/`Content-Length` overrides.
- Keep header handling case-insensitive.
- Redaction should operate case-insensitively and cover at least the names in `PRODUCT.md`.

### 6.5 Fetch response reading

Do not use `await response.text()` or `await response.json()` without first enforcing the response byte limit. Read `response.body` incrementally, count bytes, cancel on overflow, then decode/parse based on content type. Handle `HEAD`, 204, and zero-length bodies explicitly. Remember that Fetch may expose decompressed response bytes; enforce the limit on bytes actually read by the application.

### 6.6 MCP result formatting

Prefer a helper that converts a known result object to one JSON text content block. Prefer a second helper for safe tool execution errors. Do not treat an HTTP 4xx/5xx status as an MCP error. Keep all result JSON bounded.

### 6.7 JSON Schema validation

Configure Ajv explicitly for Draft-07 and strict mode. Do not add format plugins or remote schema loading for MVP. Normalize validation output rather than leaking Ajv internal objects wholesale.

### 6.8 curl quoting

The output is POSIX shell, not PowerShell. A robust implementation should single-quote values and escape embedded single quotes using the standard shell-safe sequence. Test quotes, dollar signs, backticks, newlines, and Unicode. Sensitive headers should contain a visible placeholder, not an actual value.

---

## 7. README requirements

The final README must contain:

1. Short product description and use cases.
2. Architecture diagram or compact architecture explanation.
3. Prerequisites (Node.js 20+, npm).
4. Installation and build commands.
5. Configuration table with all supported environment variables.
6. A clear warning that write methods are disabled by default and can mutate data when enabled.
7. List of all five tools, parameters, and example calls/results.
8. Local MCP host configuration example using the built `dist/index.js` path and environment variables.
9. MCP Inspector command.
10. Test and type-check commands.
11. Security limitations and safe-use guidance.
12. Known limitations and future OpenAPI roadmap item.
13. Official documentation links.

Do not claim npm publishing, remote deployment, production-grade security certification, or support for every MCP client unless actually delivered and verified.

---

## 8. Day-by-day execution suggestion

A three-day first pass is possible if work is focused, but do not sacrifice tests or security boundaries to hit it. Allow a fourth or fifth day for integration and polish if needed.

| Day | Focus | Exit condition |
|---|---|---|
| Day 1 | Bootstrap, config validation, URL boundary, Fetch client | Config and HTTP client tests pass; one request works locally |
| Day 2 | MCP server, `send_request`, remaining tools | Five tools registered and independently tested |
| Day 3 | Security review, MCP Inspector, integration tests, README | All acceptance criteria pass locally |
| Optional Day 4–5 | Improve edge cases, host setup verification, docs/demo | Clean clone-to-demo experience |

This is a suggested sequence, not a fixed commitment.

---

## 9. Final definition of done

The implementation is complete only when:

- [x] All acceptance criteria in `PRODUCT.md` are met.
- [x] All five tools are implemented and documented.
- [x] Unit tests pass.
- [x] Local HTTP integration tests pass.
- [x] MCP protocol verification passes over stdio with the official client SDK.
- [x] TypeScript type-check passes.
- [x] Production build passes.
- [x] No secrets are committed or exposed.
- [x] The server does not write diagnostics to stdout.
- [x] README instructions work from a clean checkout.
- [x] Remaining limitations are explicitly documented.

At the end, provide a concise implementation report with:

- Files created/changed.
- Tools implemented.
- Commands run and pass/fail results.
- Tests performed, including manual MCP Inspector checks.
- Security controls verified.
- Known gaps and suggested next milestone.

---

## 10. Official implementation references

Verify these references when implementing, particularly if the SDK has released a newer minor version:

- [MCP TypeScript SDK v2 — first server](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server.html)
- [MCP TypeScript SDK v2 — packages and subpath exports](https://ts.sdk.modelcontextprotocol.io/v2/get-started/packages)
- [MCP TypeScript SDK v2 — tools](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html)
- [MCP TypeScript SDK v2 — stdio serving](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio.html)
- [Official MCP TypeScript SDK repository](https://github.com/modelcontextprotocol/typescript-sdk)
- [Node.js Fetch API](https://nodejs.org/api/globals.html#fetch)
- [Node.js command-line options](https://nodejs.org/api/cli.html)
- [Ajv documentation](https://ajv.js.org/)
- [Zod documentation](https://zod.dev/)
