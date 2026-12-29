import { describe, expect, it } from "vitest";
import { shellQuote } from "../../src/utils/shell-escape.js";

describe("shellQuote", () => {
  it("quotes empty strings, spaces, and embedded single quotes for POSIX shells", () => {
    expect(shellQuote("")).toBe("''");
    expect(shellQuote("two words")).toBe("'two words'");
    expect(shellQuote("it's safe")).toBe("'it'\\''s safe'");
  });
});
