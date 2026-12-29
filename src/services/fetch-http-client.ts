import { performance } from "node:perf_hooks";
import type { HttpClient, HttpRequestOptions, NormalizedHttpResponse } from "./http-client.js";
import { HttpClientError } from "./http-client.js";

const FORBIDDEN_REQUEST_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "proxy-authorization",
  "proxy-authenticate",
  "proxy-connection",
  "http2-settings",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "expect",
]);
const SAFE_RESPONSE_HEADERS = ["content-type", "cache-control", "etag", "last-modified", "retry-after"] as const;
const MAX_INVALID_JSON_PREVIEW_CHARS = 4_096;

function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mediaType === "application/json" || mediaType.endsWith("+json");
}

function isTextContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mediaType.startsWith("text/") || ["application/xml", "application/javascript", "application/x-www-form-urlencoded"].includes(mediaType) || mediaType.endsWith("+xml");
}

function serializeBody(body: unknown, maxRequestBytes: number): string {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(body);
  } catch {
    throw new HttpClientError("invalid-request", "Request body must be JSON-serializable.");
  }
  if (serialized === undefined) throw new HttpClientError("invalid-request", "Request body must be a JSON value.");
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes > maxRequestBytes) {
    throw new HttpClientError("request-too-large", `Request body exceeds the configured ${maxRequestBytes}-byte limit.`);
  }
  return serialized;
}

export function buildRequestHeaders(options: HttpRequestOptions, hasBody: boolean): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    const normalizedName = name.toLowerCase();
    if (FORBIDDEN_REQUEST_HEADERS.has(normalizedName)) {
      throw new HttpClientError("invalid-request", `Request header '${name}' is controlled by the HTTP transport and is not allowed.`);
    }
    if (options.bearerToken && normalizedName === "authorization") {
      throw new HttpClientError("invalid-request", "Authorization cannot be overridden when API_BEARER_TOKEN is configured.");
    }
    try {
      headers.set(name, value);
    } catch {
      throw new HttpClientError("invalid-request", `Request header '${name}' has an invalid name or value.`);
    }
  }

  if (hasBody) {
    const contentType = headers.get("content-type");
    const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase();
    if (!mediaType || (mediaType !== "application/json" && !mediaType.endsWith("+json"))) {
      headers.set("content-type", "application/json");
    }
  }
  if (options.bearerToken) headers.set("authorization", `Bearer ${options.bearerToken}`);
  return headers;
}

async function readBoundedBody(response: Response, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new HttpClientError("response-too-large", `Response exceeded the configured ${maxBytes}-byte limit.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function redactText(value: string, bearerToken?: string): string {
  return bearerToken ? value.split(bearerToken).join("[REDACTED]") : value;
}

function redactJson(value: unknown, bearerToken?: string): unknown {
  if (!bearerToken) return value;
  if (typeof value === "string") return redactText(value, bearerToken);
  if (Array.isArray(value)) return value.map((item) => redactJson(item, bearerToken));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      redactText(key, bearerToken),
      redactJson(item, bearerToken),
    ]));
  }
  return value;
}

function safeResponseHeaders(response: Response, requestUrl: URL, bearerToken?: string): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const name of SAFE_RESPONSE_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) result[name] = redactText(value, bearerToken);
  }

  const location = response.headers.get("location");
  if (location !== null) {
    try {
      const resolved = new URL(location, requestUrl);
      if (resolved.origin === requestUrl.origin && !resolved.username && !resolved.password) {
        for (const key of new Set([...resolved.searchParams.keys()])) {
          if (/^(?:api[_-]?key|access[_-]?token|auth(?:orization)?|password|secret|token)$/i.test(key)) {
            resolved.searchParams.set(key, "[REDACTED]");
          }
        }
        const safeLocation = location.startsWith("/") ? `${resolved.pathname}${resolved.search}` : resolved.href;
        result.location = redactText(safeLocation, bearerToken);
      }
    } catch {
      // Ignore malformed Location values in model-facing output.
    }
  }
  return Object.freeze(result);
}

function normalizeResponse(response: Response, bytes: Uint8Array, durationMs: number, requestUrl: URL, bearerToken?: string): NormalizedHttpResponse {
  const rawContentType = response.headers.get("content-type");
  const contentType = rawContentType === null ? null : redactText(rawContentType, bearerToken);
  const headers = safeResponseHeaders(response, requestUrl, bearerToken);
  const base = {
    status: response.status,
    statusText: redactText(response.statusText, bearerToken),
    ok: response.ok,
    durationMs,
    contentType,
    responseBytes: bytes.byteLength,
    headers,
  };

  if (bytes.byteLength === 0) return { ...base, bodyKind: "empty" };
  if (isJsonContentType(rawContentType)) {
    const text = new TextDecoder().decode(bytes);
    try {
      return { ...base, bodyKind: "json", body: redactJson(JSON.parse(text) as unknown, bearerToken) };
    } catch {
      return { ...base, bodyKind: "invalid-json", bodyPreview: redactText(text.slice(0, MAX_INVALID_JSON_PREVIEW_CHARS), bearerToken) };
    }
  }
  if (isTextContentType(rawContentType)) {
    return { ...base, bodyKind: "text", body: redactText(new TextDecoder().decode(bytes), bearerToken) };
  }
  return { ...base, bodyKind: "binary" };
}

export class FetchHttpClient implements HttpClient {
  async request(options: HttpRequestOptions): Promise<NormalizedHttpResponse> {
    const hasBody = options.body !== undefined;
    if (hasBody && ["GET", "HEAD", "OPTIONS"].includes(options.method)) {
      throw new HttpClientError("invalid-request", `${options.method} requests cannot include a body.`);
    }
    const serializedBody = hasBody ? serializeBody(options.body, options.maxRequestBytes) : undefined;
    const headers = buildRequestHeaders(options, hasBody);
    const startedAt = performance.now();
    const signal = AbortSignal.timeout(options.timeoutMs);

    let response: Response;
    try {
      response = await fetch(options.url, {
        method: options.method,
        headers,
        ...(serializedBody !== undefined ? { body: serializedBody } : {}),
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === "TimeoutError")) {
        throw new HttpClientError("timeout", `Request timed out after ${options.timeoutMs} ms.`);
      }
      throw new HttpClientError("network", "Request failed because the API could not be reached.");
    }

    let bytes: Uint8Array;
    try {
      bytes = await readBoundedBody(response, options.maxResponseBytes, signal);
    } catch (error) {
      if (error instanceof HttpClientError) throw error;
      if (signal.aborted) throw new HttpClientError("timeout", `Request timed out after ${options.timeoutMs} ms.`);
      throw new HttpClientError("network", "The API response could not be read.");
    }
    return normalizeResponse(response, bytes, Math.round(performance.now() - startedAt), options.url, options.bearerToken);
  }
}
