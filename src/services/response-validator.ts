import { Ajv, type AnySchema, type ErrorObject } from "ajv";

export interface NormalizedValidationError {
  readonly instancePath: string;
  readonly keyword: string;
  readonly message: string;
  readonly params: Readonly<Record<string, unknown>>;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: readonly NormalizedValidationError[];
}

function assertNoRemoteReferences(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertNoRemoteReferences(item);
    return;
  }
  if (value === null || typeof value !== "object") return;

  for (const [key, child] of Object.entries(value)) {
    if (key === "$ref" && typeof child === "string" && !child.startsWith("#")) {
      throw new Error("Remote JSON Schema references are not allowed. Use local fragment references only.");
    }
    assertNoRemoteReferences(child);
  }
}

function normalizeError(error: ErrorObject): NormalizedValidationError {
  return {
    instancePath: error.instancePath,
    keyword: error.keyword,
    message: error.message ?? "did not satisfy the schema",
    params: error.params,
  };
}

export function validateJson(data: unknown, schema: Record<string, unknown>): ValidationResult {
  assertNoRemoteReferences(schema);

  const ajv = new Ajv({ allErrors: true, strict: true, validateSchema: true });
  let validate: ReturnType<typeof ajv.compile>;
  try {
    validate = ajv.compile(schema as AnySchema);
  } catch {
    throw new Error("The supplied JSON Schema is malformed or uses an unsupported feature.");
  }

  const valid = validate(data) as boolean;
  return {
    valid,
    errors: valid ? [] : (validate.errors ?? []).map(normalizeError),
  };
}
