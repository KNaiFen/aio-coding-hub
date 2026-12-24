import type { IqEvalMode } from "../../services/providers/iqTest";

export type EvalConfigDraft = {
  expected: string;
  extractRegex: string;
  trim: boolean;
  normalizeNumber: boolean;
  strictUniqueLine: boolean;
  mustIncludeAllText: string;
  mustIncludeAnyText: string;
  mustNotIncludeText: string;
  matchRegex: string;
  caseSensitive: boolean;
  judgeCriteria: string;
};

export function createEmptyEvalConfigDraft(): EvalConfigDraft {
  return {
    expected: "",
    extractRegex: "",
    trim: true,
    normalizeNumber: false,
    strictUniqueLine: false,
    mustIncludeAllText: "",
    mustIncludeAnyText: "",
    mustNotIncludeText: "",
    matchRegex: "",
    caseSensitive: false,
    judgeCriteria: "",
  };
}

export function parseLinesList(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function formatLinesList(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function readBoolean(record: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = record[key];
  return typeof value === "boolean" ? value : fallback;
}

export function parseEvalConfigDraft(rawJson: string): {
  draft: EvalConfigDraft;
  parseError: string | null;
} {
  const fallback = createEmptyEvalConfigDraft();
  if (!rawJson.trim()) {
    return { draft: fallback, parseError: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { draft: fallback, parseError: "原评估配置不是合法 JSON，请重新填写后保存。" };
  }
  if (!isRecord(parsed)) {
    return { draft: fallback, parseError: "原评估配置必须是 JSON 对象，请重新填写后保存。" };
  }
  return {
    draft: {
      expected: readOptionalString(parsed, "expected"),
      extractRegex: readOptionalString(parsed, "extract_regex"),
      trim: readBoolean(parsed, "trim", true),
      normalizeNumber: readBoolean(parsed, "normalize_number", false),
      strictUniqueLine: readBoolean(parsed, "strict_unique_line", false),
      mustIncludeAllText: formatLinesList(parsed.must_include_all),
      mustIncludeAnyText: formatLinesList(parsed.must_include_any),
      mustNotIncludeText: formatLinesList(parsed.must_not_include),
      matchRegex: readOptionalString(parsed, "match_regex"),
      caseSensitive: readBoolean(parsed, "case_sensitive", false),
      judgeCriteria: readOptionalString(parsed, "judge_criteria"),
    },
    parseError: null,
  };
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function validateRegexField(label: string, raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (utf8ByteLength(trimmed) > 256) {
    return `${label}不能超过 256 字节`;
  }
  // Rust `regex` accepts inline flags such as `(?is)` that JS RegExp rejects.
  if (!trimmed.startsWith("(?")) {
    try {
      new RegExp(trimmed);
    } catch {
      return `${label}不是合法正则表达式`;
    }
  }
  return null;
}

export function validateEvalConfigDraft(
  evalMode: IqEvalMode,
  draft: EvalConfigDraft
): string | null {
  if (evalMode === "exact") {
    if (!draft.expected.trim()) {
      return "精确匹配模式下必须填写期望答案";
    }
    return validateRegexField("提取正则", draft.extractRegex);
  }
  if (evalMode === "keyword_regex" || evalMode === "hybrid") {
    return validateRegexField("匹配正则", draft.matchRegex);
  }
  return null;
}

// Field names strictly match src-tauri/src/domain/iq_test/{evaluator,judge}.rs.
export function buildEvalConfigJson(evalMode: IqEvalMode, draft: EvalConfigDraft): string {
  if (evalMode === "fingerprint") {
    return "{}";
  }
  if (evalMode === "exact") {
    const config: Record<string, unknown> = {
      expected: draft.expected.trim(),
      case_sensitive: draft.caseSensitive,
      trim: draft.trim,
      normalize_number: draft.normalizeNumber,
      strict_unique_line: draft.strictUniqueLine,
    };
    const extractRegex = draft.extractRegex.trim();
    if (extractRegex) {
      config.extract_regex = extractRegex;
    }
    return JSON.stringify(config);
  }

  if (evalMode === "keyword_regex") {
    const config: Record<string, unknown> = {
      must_include_all: parseLinesList(draft.mustIncludeAllText),
      must_include_any: parseLinesList(draft.mustIncludeAnyText),
      must_not_include: parseLinesList(draft.mustNotIncludeText),
      case_sensitive: draft.caseSensitive,
    };
    const matchRegex = draft.matchRegex.trim();
    if (matchRegex) {
      config.match_regex = matchRegex;
    }
    return JSON.stringify(config);
  }

  if (evalMode === "llm_judge") {
    const config: Record<string, unknown> = {};
    const criteria = draft.judgeCriteria.trim();
    if (criteria) {
      config.judge_criteria = criteria;
    }
    return JSON.stringify(config);
  }

  const config: Record<string, unknown> = {
    must_include_all: parseLinesList(draft.mustIncludeAllText),
    must_include_any: parseLinesList(draft.mustIncludeAnyText),
    must_not_include: parseLinesList(draft.mustNotIncludeText),
    case_sensitive: draft.caseSensitive,
  };
  const matchRegex = draft.matchRegex.trim();
  if (matchRegex) {
    config.match_regex = matchRegex;
  }
  const criteria = draft.judgeCriteria.trim();
  if (criteria) {
    config.judge_criteria = criteria;
  }
  return JSON.stringify(config);
}
