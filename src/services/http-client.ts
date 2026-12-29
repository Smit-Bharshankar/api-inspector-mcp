import type { HttpMethod } from "../config/env.js";

export interface HttpRequestOptions {
  readonly method: HttpMethod;
  readonly url: URL;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly timeoutMs: number;
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
  readonly bearerToken?: string;
}

export type ResponseBodyKind = "json" | "text" | "empty" | "invalid-json" | "binary";

export interface NormalizedHttpResponse {
  readonly status: number;
  readonly statusText: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly contentType: string | null;
  readonly bodyKind: ResponseBodyKind;
  readonly body?: unknown;
  readonly bodyPreview?: string;
  readonly responseBytes: number;
  readonly headers: Readonly<Record<string, string>>;
}

export interface HttpClient {
  request(options: HttpRequestOptions): Promise<NormalizedHttpResponse>;
}

export type HttpClientErrorCode = "invalid-request" | "request-too-large" | "response-too-large" | "timeout" | "network";

export class HttpClientError extends Error {
  constructor(readonly code: HttpClientErrorCode, message: string) {
    super(message);
    this.name = "HttpClientError";
  }
}
