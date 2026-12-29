import { describe, expect, it } from "vitest";
import { validateJson } from "../../src/services/response-validator.js";

describe("validateJson", () => {
  it("returns a valid result with no errors", () => {
    const result = validateJson({ id: 12, name: "Mira" }, {
      type: "object",
      required: ["id", "name"],
      properties: { id: { type: "integer" }, name: { type: "string" } },
      additionalProperties: false,
    });
    expect(result).toEqual({ valid: true, errors: [] });
  });

  it("normalizes all validation errors", () => {
    const result = validateJson({ id: "bad", extra: true }, {
      type: "object",
      required: ["name"],
      properties: { id: { type: "integer" }, name: { type: "string" } },
      additionalProperties: false,
    });
    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.keyword)).toEqual(["required", "additionalProperties", "type"]);
    expect(result.errors[2]).toMatchObject({ instancePath: "/id", keyword: "type", message: "must be integer", params: { type: "integer" } });
  });

  it("supports local references without loading remote schemas", () => {
    const result = validateJson({ id: "x" }, {
      $ref: "#/definitions/item",
      definitions: { item: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
    });
    expect(result.valid).toBe(true);
    expect(() => validateJson({}, { $ref: "https://schemas.example.test/data.json" })).toThrow(/remote.*not allowed/i);
  });

  it("rejects malformed schemas with a safe error", () => {
    expect(() => validateJson({}, { type: "unsupported-type" })).toThrow(/malformed or uses an unsupported feature/i);
  });
});
