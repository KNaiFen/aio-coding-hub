import { describe, expect, it } from "vitest";
import {
  MAX_CUSTOM_HEADERS,
  normalizeCustomHeaders,
  validateCustomHeaders,
} from "../providerCustomHeaders";

describe("provider custom headers", () => {
  it("omits blank drafts and normalizes valid names and values in backend order", () => {
    const headers = [
      { name: " X-Z ", value: "  合成值  " },
      { name: "", value: "" },
      { name: " X-A ", value: "a b" },
    ];

    expect(validateCustomHeaders(headers)).toEqual({
      countError: null,
      rowErrors: [null, null, null],
    });
    expect(normalizeCustomHeaders(headers)).toEqual([
      { name: "x-a", value: "a b" },
      { name: "x-z", value: "合成值" },
    ]);
  });

  it("rejects all backend protected names and prefixes without regard to case", () => {
    const names = [
      "Host",
      "Content-Length",
      "Transfer-Encoding",
      "Connection",
      "Keep-Alive",
      "TE",
      "Trailer",
      "Upgrade",
      "Proxy-Authorization",
      "Proxy-Connection",
      "Content-Type",
      "Content-Encoding",
      "Authorization",
      "X-Api-Key",
      "X-Goog-Api-Key",
      "Cookie",
      "Set-Cookie",
      "Anthropic-Version",
      "Anthropic-Beta",
      "Originator",
      "User-Agent",
      "ChatGPT-Account-ID",
      "Session_ID",
      "X-Session-ID",
      "Conversation_ID",
      "Forwarded",
      "X-Real-IP",
      "X-Stainless-X",
      "X-AIO-X",
      "X-Forwarded-X",
    ];
    const { rowErrors } = validateCustomHeaders(names.map((name) => ({ name, value: "synthetic" })));
    expect(rowErrors).toEqual(names.map(() => "该请求头由网关管理，无法自定义"));
  });

  it("checks row completeness, duplicates, controls and raw UTF-8 byte bounds", () => {
    const { rowErrors } = validateCustomHeaders([
      { name: "X-Example", value: "valid" },
      { name: " x-example ", value: "different" },
      { name: "bad name", value: "valid" },
      { name: "x-K", value: "valid" },
      { name: "", value: "missing-name" },
      { name: "x-empty", value: " " },
      { name: "\tx-leading-tab", value: "valid" },
      { name: "x-control", value: "valid\u0085" },
      { name: "x".repeat(128), value: "é".repeat(4096) },
      { name: ` ${"x".repeat(128)}`, value: "valid" },
      { name: "x-large", value: ` ${"é".repeat(4096)}` },
    ]);
    expect(rowErrors).toEqual([
      null,
      "请求头名称重复",
      "请输入有效的请求头名称",
      "请输入有效的请求头名称",
      "请输入有效的请求头名称",
      "请输入请求头值",
      "请求头不能包含控制字符",
      "请求头不能包含控制字符",
      null,
      "请求头名称最多 128 字节",
      "请求头值最多 8192 字节",
    ]);
  });

  it("allows 32 rows and rejects a 33rd", () => {
    const headers = Array.from({ length: MAX_CUSTOM_HEADERS + 1 }, (_, index) => ({
      name: `x-example-${index}`,
      value: "synthetic",
    }));
    expect(validateCustomHeaders(headers.slice(1)).countError).toBeNull();
    expect(validateCustomHeaders(headers).countError).toBe("最多添加 32 个自定义请求头");
  });
});
