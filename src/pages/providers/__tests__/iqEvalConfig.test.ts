import { describe, expect, it } from "vitest";
import {
  buildEvalConfigJson,
  parseEvalConfigDraft,
} from "../iqEvalConfig";

describe("pages/providers/iqEvalConfig", () => {
  it("round-trips strict_unique_line for exact evaluation configs", () => {
    const raw = JSON.stringify({
      expected: "21",
      case_sensitive: true,
      trim: true,
      normalize_number: true,
      strict_unique_line: true,
    });
    const parsed = parseEvalConfigDraft(raw);
    expect(parsed.parseError).toBeNull();
    expect(parsed.draft.strictUniqueLine).toBe(true);
    expect(JSON.parse(buildEvalConfigJson("exact", parsed.draft))).toEqual({
      expected: "21",
      case_sensitive: true,
      trim: true,
      normalize_number: true,
      strict_unique_line: true,
    });
  });

  it("defaults strict_unique_line to false when omitted in legacy exact configs", () => {
    const parsed = parseEvalConfigDraft(JSON.stringify({ expected: "9" }));
    expect(parsed.parseError).toBeNull();
    expect(parsed.draft.strictUniqueLine).toBe(false);
    expect(JSON.parse(buildEvalConfigJson("exact", parsed.draft))).toEqual({
      expected: "9",
      case_sensitive: false,
      trim: true,
      normalize_number: false,
      strict_unique_line: false,
    });
  });
});
