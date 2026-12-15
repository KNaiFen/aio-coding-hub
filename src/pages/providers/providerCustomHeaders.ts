import type { ProviderCustomHeader } from "../../services/providers/providers";

export type CustomHeaderRow = ProviderCustomHeader & { id: number };

// Keep the limits and reserved names aligned with shared/provider_headers.rs.
export const MAX_CUSTOM_HEADERS = 32;
const MAX_NAME_BYTES = 128;
const MAX_VALUE_BYTES = 8 * 1024;
const PROTECTED_NAMES = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "content-type",
  "content-encoding",
  "authorization",
  "x-api-key",
  "x-goog-api-key",
  "cookie",
  "set-cookie",
  "anthropic-version",
  "anthropic-beta",
  "originator",
  "user-agent",
  "chatgpt-account-id",
  "session_id",
  "x-session-id",
  "conversation_id",
  "forwarded",
  "x-real-ip",
]);
const PROTECTED_PREFIXES = ["x-stainless-", "x-aio-", "x-forwarded-"];
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/i;
const CONTROL_CHARACTER = /\p{Cc}/u;
const encoder = new TextEncoder();
const trimSpaces = (value: string) => value.replace(/^ +| +$/g, "");

export function validateCustomHeaders(headers: readonly ProviderCustomHeader[]) {
  const seen = new Set<string>();
  const rowErrors = headers.map(({ name: rawName, value: rawValue }) => {
    if (encoder.encode(rawName).length > MAX_NAME_BYTES) return "请求头名称最多 128 字节";
    if (encoder.encode(rawValue).length > MAX_VALUE_BYTES) return "请求头值最多 8192 字节";
    if (CONTROL_CHARACTER.test(rawName) || CONTROL_CHARACTER.test(rawValue)) {
      return "请求头不能包含控制字符";
    }
    const trimmedName = trimSpaces(rawName);
    const value = trimSpaces(rawValue);
    if (!trimmedName && !value) return null;
    if (!HEADER_NAME.test(trimmedName)) return "请输入有效的请求头名称";
    const name = trimmedName.toLowerCase();
    if (PROTECTED_NAMES.has(name) || PROTECTED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      return "该请求头由网关管理，无法自定义";
    }
    if (seen.has(name)) return "请求头名称重复";
    seen.add(name);
    if (!value) return "请输入请求头值";
    return null;
  });
  const countError =
    headers.length > MAX_CUSTOM_HEADERS ? `最多添加 ${MAX_CUSTOM_HEADERS} 个自定义请求头` : null;
  return { rowErrors, countError };
}

/** Call after validation. Empty editor rows are not sent to the backend. */
export function normalizeCustomHeaders(headers: readonly ProviderCustomHeader[]) {
  return headers
    .map(({ name, value }) => ({ name: trimSpaces(name).toLowerCase(), value: trimSpaces(value) }))
    .filter(({ name }) => name !== "")
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
