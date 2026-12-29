export type DifferenceType = "added" | "removed" | "changed";

export interface JsonDifference {
  readonly type: DifferenceType;
  readonly path: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

export interface JsonDiffResult {
  readonly equal: boolean;
  readonly differenceCount: number;
  readonly truncated: boolean;
  readonly differences: readonly JsonDifference[];
}

function escapePointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

function childPath(parent: string, token: string): string {
  return `${parent}/${escapePointerToken(token)}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function samePrimitive(a: unknown, b: unknown): boolean {
  return Object.is(a, b);
}

export function compareJson(before: unknown, after: unknown, maxDifferences = 100): JsonDiffResult {
  if (!Number.isInteger(maxDifferences) || maxDifferences < 1 || maxDifferences > 500) {
    throw new Error("maxDifferences must be an integer between 1 and 500.");
  }

  const differences: JsonDifference[] = [];
  let truncated = false;
  let stopped = false;

  const addDifference = (difference: JsonDifference): void => {
    if (differences.length >= maxDifferences) {
      truncated = true;
      stopped = true;
      return;
    }
    differences.push(difference);
  };

  const visit = (left: unknown, right: unknown, path: string): void => {
    if (stopped) return;
    if (isObject(left) && isObject(right)) {
      const leftKeys = Object.keys(left);
      const rightKeys = Object.keys(right);
      const rightSet = new Set(rightKeys);
      const leftSet = new Set(leftKeys);
      for (const key of leftKeys) {
        if (!rightSet.has(key)) addDifference({ type: "removed", path: childPath(path, key), before: left[key] });
        else visit(left[key], right[key], childPath(path, key));
        if (stopped) return;
      }
      for (const key of rightKeys) {
        if (!leftSet.has(key)) addDifference({ type: "added", path: childPath(path, key), after: right[key] });
        if (stopped) return;
      }
      return;
    }

    if (Array.isArray(left) && Array.isArray(right)) {
      const commonLength = Math.min(left.length, right.length);
      for (let index = 0; index < commonLength; index += 1) {
        visit(left[index], right[index], childPath(path, String(index)));
        if (stopped) return;
      }
      for (let index = commonLength; index < left.length; index += 1) {
        addDifference({ type: "removed", path: childPath(path, String(index)), before: left[index] });
        if (stopped) return;
      }
      for (let index = commonLength; index < right.length; index += 1) {
        addDifference({ type: "added", path: childPath(path, String(index)), after: right[index] });
        if (stopped) return;
      }
      return;
    }

    if (!samePrimitive(left, right)) addDifference({ type: "changed", path, before: left, after: right });
  };

  visit(before, after, "");
  return {
    equal: differences.length === 0 && !truncated,
    differenceCount: differences.length,
    truncated,
    differences,
  };
}
