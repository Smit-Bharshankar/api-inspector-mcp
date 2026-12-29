const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export class ApiPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiPathError";
  }
}

/** Resolve a tool-supplied path while preserving the configured API origin. */
export function resolveApiUrl(baseUrl: URL, path: string): URL {
  if (typeof path !== "string" || path.length === 0) {
    throw new ApiPathError("Path must be a non-empty absolute path beginning with '/'.");
  }
  if (!path.startsWith("/")) {
    throw new ApiPathError("Path must begin with '/' and stay within the configured API origin.");
  }
  if (path.startsWith("//")) throw new ApiPathError("Protocol-relative paths are not allowed.");
  if (path.includes("\\")) throw new ApiPathError("Backslashes are not allowed in API paths.");
  if (path.includes("?")) throw new ApiPathError("Put query parameters in the query field, not in path.");
  if (path.includes("#")) throw new ApiPathError("Fragments are not allowed in API paths.");
  if (CONTROL_CHARACTERS.test(path)) throw new ApiPathError("Control characters are not allowed in API paths.");

  let resolved: URL;
  try {
    resolved = new URL(path, baseUrl);
  } catch {
    throw new ApiPathError("Path is not a valid URL path.");
  }

  if (resolved.origin !== baseUrl.origin) {
    throw new ApiPathError("Path must stay within the configured API origin.");
  }

  return resolved;
}
