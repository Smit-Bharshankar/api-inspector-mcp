import { resolveApiUrl } from "../utils/resolve-api-url.js";

export const HTTP_METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface AppConfig {
  readonly baseUrl: URL;
  readonly allowedMethods: readonly HttpMethod[];
  readonly timeoutMs: number;
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
  readonly healthPath: string;
  readonly bearerToken?: string;
}

const DEFAULT_METHODS: readonly HttpMethod[] = ["GET", "HEAD", "OPTIONS"];
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_REQUEST_BYTES = 262_144;
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;
const MAX_REQUEST_BYTES = 16 * 1_048_576;
const MAX_RESPONSE_BYTES = 64 * 1_048_576;

function parsePositiveInteger(
  raw: string | undefined,
  name: string,
  fallback: number,
  maximum: number,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}.`);
  }

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}.`);
  }
  return value;
}

function parseBaseUrl(raw: string | undefined): URL {
  if (!raw?.trim()) throw new Error("API_BASE_URL is required.");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("API_BASE_URL must be a valid absolute HTTP or HTTPS URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("API_BASE_URL must use HTTP or HTTPS.");
  }
  if (!url.hostname) throw new Error("API_BASE_URL must include a host.");
  if (url.username || url.password) throw new Error("API_BASE_URL must not contain credentials.");
  if (url.search || url.hash) throw new Error("API_BASE_URL must not contain a query string or fragment.");
  if (url.pathname !== "/") throw new Error("API_BASE_URL must contain only an origin, without an API path.");

  return url;
}

function parseAllowedMethods(raw: string | undefined): readonly HttpMethod[] {
  if (raw === undefined || raw.trim() === "") return DEFAULT_METHODS;

  const values = raw.split(",").map((method) => method.trim().toUpperCase());
  if (values.some((method) => method.length === 0)) {
    throw new Error("API_ALLOWED_METHODS contains an empty method.");
  }

  const methods: HttpMethod[] = [];
  for (const method of values) {
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
      throw new Error(`API_ALLOWED_METHODS contains an unsupported method: ${method}.`);
    }
    if (!methods.includes(method as HttpMethod)) methods.push(method as HttpMethod);
  }

  return Object.freeze(methods);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const baseUrl = parseBaseUrl(env.API_BASE_URL);
  const allowedMethods = parseAllowedMethods(env.API_ALLOWED_METHODS);
  const timeoutMs = parsePositiveInteger(env.API_TIMEOUT_MS, "API_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, 60_000);
  if (timeoutMs < 100) throw new Error("API_TIMEOUT_MS must be between 100 and 60000.");

  const maxRequestBytes = parsePositiveInteger(
    env.API_MAX_REQUEST_BYTES,
    "API_MAX_REQUEST_BYTES",
    DEFAULT_MAX_REQUEST_BYTES,
    MAX_REQUEST_BYTES,
  );
  const maxResponseBytes = parsePositiveInteger(
    env.API_MAX_RESPONSE_BYTES,
    "API_MAX_RESPONSE_BYTES",
    DEFAULT_MAX_RESPONSE_BYTES,
    MAX_RESPONSE_BYTES,
  );

  const healthPath = env.API_HEALTH_PATH?.trim() || "/health";
  resolveApiUrl(baseUrl, healthPath);
  const baseUrlHref = baseUrl.href;

  return Object.freeze({
    get baseUrl() { return new URL(baseUrlHref); },
    allowedMethods,
    timeoutMs,
    maxRequestBytes,
    maxResponseBytes,
    healthPath,
    ...(env.API_BEARER_TOKEN ? { bearerToken: env.API_BEARER_TOKEN } : {}),
  });
}
