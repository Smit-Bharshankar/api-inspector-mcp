import { describe, expect, it } from "vitest";
import { compareJson } from "../../src/services/json-diff.js";

describe("compareJson", () => {
  it("reports added, removed, and changed values recursively", () => {
    const result = compareJson({ user: { status: "pending", old: true } }, { user: { status: "active", email: "a@example.test" } });
    expect(result).toMatchObject({ equal: false, differenceCount: 3, truncated: false });
    expect(result.differences).toEqual([
      { type: "changed", path: "/user/status", before: "pending", after: "active" },
      { type: "removed", path: "/user/old", before: true },
      { type: "added", path: "/user/email", after: "a@example.test" },
    ]);
  });

  it("escapes JSON Pointer tokens and compares arrays by index", () => {
    const result = compareJson({ "a/b~c": [1, 2] }, { "a/b~c": [2, 1, 3] });
    expect(result.differences).toEqual([
      { type: "changed", path: "/a~1b~0c/0", before: 1, after: 2 },
      { type: "changed", path: "/a~1b~0c/1", before: 2, after: 1 },
      { type: "added", path: "/a~1b~0c/2", after: 3 },
    ]);
  });

  it("treats incompatible types as a change at the current path", () => {
    expect(compareJson({ value: [] }, { value: {} }).differences).toEqual([
      { type: "changed", path: "/value", before: [], after: {} },
    ]);
  });

  it("stops at the limit and marks truncation only when another change exists", () => {
    expect(compareJson({ a: 1 }, { a: 1, b: 2 }, 1)).toMatchObject({ differenceCount: 1, truncated: false });
    expect(compareJson({}, { a: 1, b: 2 }, 1)).toMatchObject({ differenceCount: 1, truncated: true });
  });

  it("does not mutate inputs and validates the limit", () => {
    const before = { value: [1, 2] };
    const after = { value: [1] };
    compareJson(before, after);
    expect(before).toEqual({ value: [1, 2] });
    expect(after).toEqual({ value: [1] });
    expect(() => compareJson({}, {}, 0)).toThrow(/between 1 and 500/);
  });
});
