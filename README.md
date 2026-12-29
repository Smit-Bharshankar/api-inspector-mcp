# API Inspector MCP

**Status: In Development** · **Collection: AI Developer Toolkit**

API Inspector MCP is an MCP server that gives AI agents structured capabilities to inspect and test REST APIs. It focuses on safe HTTP execution, response validation, API health checks and structured debugging support.

## Problem and approach

An AI assistant can read API code and documentation, but it needs a controlled way to call a developer's running API and receive results in a predictable format. API Inspector MCP exposes five tools around one operator-configured API origin. The server validates tool inputs, applies request policies, performs the HTTP exchange, and returns bounded, structured results over local stdio.

## Features

- Five MCP tools for sending requests, validating JSON, comparing responses, generating curl commands, and checking API health.
- One configured HTTP or HTTPS origin; tools accept relative paths only.
- Read-only HTTP methods by default. Write methods require explicit operator configuration.
- Request and response byte limits, per-request timeouts, and manual redirect handling.
- Server-side bearer token support with response redaction.
- Local-only automated HTTP fixtures and MCP stdio integration coverage.

## Architecture

```text
MCP host ──stdio──> MCP server and Zod inputs
                         │
                         ├── tools: request · validate · compare · curl · health
                         ├── services: Fetch client · Ajv · JSON diff
                         └── configured origin only ──HTTP(S)──> developer API
```

The MCP server is built with the official TypeScript SDK v2. Tool handlers use a small `HttpClient` interface; the runtime implementation uses Node.js Fetch. Ajv validates response data against JSON Schema Draft-07. Configuration is read and validated once at startup.

## Requirements

- Node.js 20 or newer
- npm
- An MCP-compatible host

## Consumer installation

The package requires Node.js 20 or newer. Once published, run it without a global install with:

```sh
npx -y @smitxcode/api-inspector-mcp
```

Or install the CLI globally:

```sh
npm install --global @smitxcode/api-inspector-mcp
api-inspector-mcp
```

The command starts the MCP server over stdio and reads configuration from the environment supplied by the MCP host. `API_BASE_URL` is required. Use the host examples below to pass it.

## MCP client setup

### Codex CLI and IDE

Codex CLI and the IDE extension share `~/.codex/config.toml`. On Windows, the home directory is normally `%USERPROFILE%\.codex\config.toml`. Add:

```toml
[mcp_servers.api-inspector]
command = "npx"
args = ["-y", "@smitxcode/api-inspector-mcp"]

[mcp_servers.api-inspector.env]
API_BASE_URL = "http://127.0.0.1:3000"
API_ALLOWED_METHODS = "GET,HEAD,OPTIONS"
API_TIMEOUT_MS = "10000"
```

### Claude Desktop on Windows

In Claude Desktop, open **Settings → Developer → Edit Config**. The config file is usually `%APPDATA%\Claude\claude_desktop_config.json`. Add this entry inside its existing `mcpServers` object:

```json
{
  "mcpServers": {
    "api-inspector": {
      "command": "npx",
      "args": ["-y", "@smitxcode/api-inspector-mcp"],
      "env": {
        "API_BASE_URL": "http://127.0.0.1:3000",
        "API_ALLOWED_METHODS": "GET,HEAD,OPTIONS",
        "API_TIMEOUT_MS": "10000"
      }
    }
  }
}
```

### Claude Desktop on macOS and Linux

Open Claude Desktop's **Settings → Developer → Edit Config**. The usual paths are `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS and `~/.config/Claude/claude_desktop_config.json` on Linux. Add the same `mcpServers.api-inspector` entry shown above. Restart Claude Desktop after saving the file.

On Windows, if the host cannot resolve `npx`, set `command` to the full path of `npx.cmd` from the Node.js installation. Keep `API_BEARER_TOKEN` in private host environment settings; add it to the `env` object only when the target API requires it.

## Install and run from source

For contributors working from a source checkout:

```sh
npm ci
npm run build
npm run typecheck
npm test
```

Copy `.env.example` to `.env` for local development and set `API_BASE_URL` to the origin of the API you are authorized to test. `.env` is ignored by Git.

PowerShell:

```powershell
Copy-Item .env.example .env
npm run dev
```

The development command loads `.env`. MCP hosts normally provide environment variables themselves and can start the compiled server with `node dist/index.js`. `npm test` builds the server before running the tests because the stdio integration test launches the production entry point. To check the distributable file list before release, run `npm pack --dry-run`.

## Configuration

| Variable | Required | Default | Valid values and purpose |
|---|---:|---|---|
| `API_BASE_URL` | Yes | — | Absolute HTTP(S) origin only, such as `http://127.0.0.1:3000`; no credentials, path, query, or fragment |
| `API_ALLOWED_METHODS` | No | `GET,HEAD,OPTIONS` | Comma-separated allowlist from `GET,HEAD,OPTIONS,POST,PUT,PATCH,DELETE` |
| `API_TIMEOUT_MS` | No | `10000` | Integer from 100 to 60000 milliseconds |
| `API_MAX_REQUEST_BYTES` | No | `262144` | Positive integer from 1 to 16777216 bytes |
| `API_MAX_RESPONSE_BYTES` | No | `1048576` | Positive integer from 1 to 67108864 bytes |
| `API_HEALTH_PATH` | No | `/health` | Relative API path beginning with `/`; query belongs in no path |
| `API_BEARER_TOKEN` | No | unset | Optional server-side bearer token; do not put it in source control |

## MCP tools

### `send_request`

Inputs: `method`, `path`, and optional `query`, `headers`, and JSON `body`. Query values can be strings, numbers, booleans, or arrays of those values. Arrays become repeated query parameters.

```json
{
  "method": "GET",
  "path": "/api/users/42",
  "query": { "include": ["profile", "roles"] }
}
```

HTTP 4xx and 5xx responses are returned as ordinary response data. Invalid paths, disabled methods, timeouts, network failures, and size-limit failures are tool errors. The server does not retry requests.

### `validate_response`

Inputs: JSON `data` and a JSON Schema Draft-07 `schema`. Local fragment `$ref` references are supported; remote references are rejected. A schema mismatch is a normal result with `valid: false`.

```json
{
  "data": { "id": "wrong" },
  "schema": { "type": "object", "properties": { "id": { "type": "integer" } } }
}
```

Returns `valid` and normalized errors containing `instancePath`, `keyword`, `message`, and `params`.

### `compare_responses`

Inputs: JSON `before`, JSON `after`, and optional integer `maxDifferences` (default 100, range 1–500). Objects are compared recursively. Arrays are compared by index, so reordering may appear as multiple changes. Paths use JSON Pointer escaping.

```json
{
  "before": { "user": { "status": "pending" } },
  "after": { "user": { "status": "active", "email": "user@example.test" } },
  "maxDifferences": 100
}
```

Returns `equal`, `differenceCount`, `truncated`, and a list of added, removed, or changed values.

### `generate_curl`

Accepts the same request description as `send_request` and returns a POSIX shell command. It does not execute the command. Sensitive header values and common secret query parameters are replaced with `<REDACTED>`; fill those values in before running the command.

### `check_api_health`

Takes no arguments and sends one GET request to `API_HEALTH_PATH`. Any HTTP response means `reachable: true`; `healthy` is true only for a 2xx status.

## Security and known limitations

- The model cannot select an arbitrary URL. The operator configures one origin, and path resolution checks that origin.
- Redirects are not followed. Cross-origin `Location` values are omitted.
- Write methods (`POST`, `PUT`, `PATCH`, `DELETE`) are disabled by default. Enabling them can change API data.
- Hop-by-hop and transport-managed request headers are rejected. The server returns only a small allowlist of response headers.
- Response bodies are read with a byte cap. Binary bytes are not returned; invalid JSON gets a bounded preview.
- The bearer token is injected by the server and redacted from response text and JSON if echoed by the API.
- This single-origin boundary is not a general-purpose SSRF firewall. Configure only APIs you are authorized to test.
- MVP supports one origin, stdio transport, JSON request bodies, and bearer-token auth. It has no OpenAPI import, OAuth flow, cookie jar, multipart upload, persistent storage, or remote MCP transport.

## Tests and MCP Inspector

Automated tests use local HTTP servers bound to `127.0.0.1`; they do not call external APIs. The stdio integration test uses the official MCP client SDK to initialize the server, list all tools, and call each tool.

```sh
npm run typecheck
npm run build
npm test
npm run inspect
```

`npm run inspect` starts MCP Inspector with the built server. Configure `API_BASE_URL` in Inspector's server environment before calling request or health tools. Inspector's interactive UI has not been manually exercised yet.

## Project structure

```text
src/
  config/env.ts                  startup configuration and validation
  services/fetch-http-client.ts  bounded Fetch implementation
  services/http-client.ts        HTTP client types and safe errors
  services/json-diff.ts          recursive JSON comparison
  services/response-validator.ts Ajv wrapper
  utils/                         URL policy and shell quoting
  server.ts                      MCP tool registration
  index.ts                       stdio entry point
tests/
  unit/                          configuration, URL, diff, schema, quoting
  integration/                   local HTTP and MCP stdio behavior
```

## Roadmap

1. OpenAPI support for inspecting operations and schemas.
2. Multiple named environments from a fixed operator allowlist.
3. Small declarative request collections.
4. Additional authentication methods when a concrete use case requires them.
5. Remote transport only with a justified deployment and authentication model.

The API Debugging and Code Review Skills are planned as separate AI Developer Toolkit repositories; links will be added once those repositories exist.

## Contribution and license

The product and build plan are the project specifications. Changes should preserve their security requirements and include tests for behavior changes. No license file has been added; licensing remains to be selected by the project owner.

## Official references

- [MCP TypeScript SDK v2: first server](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server.html)
- [MCP TypeScript SDK v2: package layout](https://ts.sdk.modelcontextprotocol.io/v2/get-started/packages)
- [MCP TypeScript SDK v2: tools](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html)
- [MCP TypeScript SDK v2: stdio](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio.html)
- [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
- [Claude Desktop local MCP setup](https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers)
- [Node.js Fetch](https://nodejs.org/api/globals.html#fetch)
- [Ajv documentation](https://ajv.js.org/)
- [Zod documentation](https://zod.dev/)
