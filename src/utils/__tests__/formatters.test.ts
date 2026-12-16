import { describe, expect, it } from "vitest";
import {
  computeOutputTokensPerSecond,
  formatBytes,
  formatCompactDurationMs,
  formatCompactTokens,
  formatCountdownSeconds,
  formatDurationMs,
  formatDurationMsShort,
  formatInteger,
  formatIsoDateTime,
  formatPercent,
  formatRelativeTimeFromMs,
  formatRelativeTimeFromUnixSeconds,
  formatTokensPerSecond,
  formatTokensPerSecondShort,
  formatUnixSeconds,
  formatUsd,
  formatUsdCompact,
  formatUsdRaw,
  formatUsdShort,
  sanitizeTtfbMs,
} from "../formatters";

describe("utils/formatters", () => {
  it("formatDurationMs variants", () => {
    expect(formatDurationMs(null)).toBe("—");
    expect(formatDurationMs(12.2)).toBe("12ms");
    expect(formatDurationMs(1200)).toBe("1.20s");
    expect(formatDurationMs(61_000)).toBe("1m1.0s");

    expect(formatDurationMsShort(null)).toBe("—");
    expect(formatDurationMsShort(999)).toBe("999ms");
    expect(formatDurationMsShort(1200)).toBe("1.2s");
    expect(formatDurationMsShort(61_000)).toBe("1m");
    expect(formatDurationMsShort(3_660_000)).toBe("1h1m");
  });

  it("formatCompactDurationMs", () => {
    expect(formatCompactDurationMs(null)).toBe("—");
    expect(formatCompactDurationMs(0)).toBe("0s");
    expect(formatCompactDurationMs(999)).toBe("<1s");
    expect(formatCompactDurationMs(1000)).toBe("1s");
    expect(formatCompactDurationMs(42_000)).toBe("42s");
    expect(formatCompactDurationMs(5 * 60_000 + 8_000)).toBe("5m8s");
    expect(formatCompactDurationMs(3 * 3_600_000 + 23_000)).toBe("3h23s");
    expect(formatCompactDurationMs(3_720_000 + 3_000)).toBe("1h2m3s");
  });

  it("sanitizeTtfbMs", () => {
    expect(sanitizeTtfbMs(null, 1)).toBeNull();
    expect(sanitizeTtfbMs(10, null)).toBeNull();
    expect(sanitizeTtfbMs(10, 10)).toBe(10);
    expect(sanitizeTtfbMs(9, 10)).toBe(9);
    expect(sanitizeTtfbMs(11, 10)).toBeNull();
  });

  it("formatInteger / percent", () => {
    expect(formatInteger(undefined)).toBe("—");
    expect(formatInteger(12.7)).toBe("13");
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(0.1234, 2)).toBe("12.34%");
    expect(formatPercent(0.1234, Number.NaN)).toBe("12%");
  });

  it("tokens per second", () => {
    expect(computeOutputTokensPerSecond(null, 1000, 1)).toBeNull();
    expect(computeOutputTokensPerSecond(10, 0, 1)).toBeNull();
    expect(computeOutputTokensPerSecond(0, 1000, 1)).toBeNull();
    expect(computeOutputTokensPerSecond(10, 1000, 1)).toBeCloseTo(10 / 1.0);
    expect(formatTokensPerSecond(1.23)).toContain("Token/秒");
    expect(formatTokensPerSecond(39, true)).toContain("39.0 ≈Token/秒");
  });

  it("formats compact token counts while preserving the missing and zero states", () => {
    expect(formatCompactTokens(null)).toBe("—");
    expect(formatCompactTokens(0)).toBe("0");
    expect(formatCompactTokens(817_700)).toBe("817.7K");
    expect(formatCompactTokens(124_600_000)).toBe("124.6M");
    expect(formatCompactTokens(1_800_000_000)).toBe("1.80B");
    expect(formatCompactTokens(1_250_000_000_000)).toBe("1.25T");
  });

  it("tokens per second requires a confirmed final-upstream attempt", () => {
    expect(computeOutputTokensPerSecond(1200, 200, 0)).toBeNull();
    expect(computeOutputTokensPerSecond(1200, null, 1)).toBeNull();
  });

  it("tokens per second includes TTFT in the final upstream attempt", () => {
    expect(computeOutputTokensPerSecond(200, 2000, 1)).toBeCloseTo(100, 0);
    expect(computeOutputTokensPerSecond(439, 29520, 1)).toBeCloseTo(439 / 29.52, 1);
  });

  it("USD formatting", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(0)).toBe("$0.000000");
    expect(formatUsdRaw(0.12)).toBe("$0.12");
    expect(formatUsdRaw(null)).toBe("—");
    expect(formatUsdShort(null)).toBe("—");
    expect(formatUsdShort(1.2)).toBe("$1.20");
  });

  it("time formatters", () => {
    expect(formatUnixSeconds(null)).toBe("—");
    expect(formatCountdownSeconds(null)).toBe("—");
    expect(formatCountdownSeconds(61)).toBe("01:01");
    expect(formatCountdownSeconds(3661)).toBe("1:01:01");
    expect(formatRelativeTimeFromMs(null)).toBe("—");
    expect(formatRelativeTimeFromMs(0, Number.NaN)).toBe("—");
    expect(formatRelativeTimeFromMs(0, 0)).toBe("<1分钟");
    expect(formatRelativeTimeFromMs(0, 2 * 3_600_000)).toBe("2小时");
    expect(formatRelativeTimeFromMs(0, 2 * 86_400_000)).toBe("2天");
    expect(formatRelativeTimeFromUnixSeconds(null)).toBe("—");
    expect(formatRelativeTimeFromUnixSeconds(0, 60_000)).toBe("1分钟");
  });

  it("bytes and ISO datetime", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(-1)).toBe("—");
    expect(formatBytes(10)).toBe("10 B");
    expect(formatBytes(1024)).toContain("KB");
    expect(formatBytes(1_500_000)).toContain("MB");
    expect(formatBytes(2_000_000_000)).toContain("GB");
    expect(formatIsoDateTime("")).toBe("—");
    expect(formatIsoDateTime("not-a-date")).toBe("not-a-date");
    expect(formatIsoDateTime("2020-01-02T12:00:00Z")).toContain("2020-01-02");
  });

  it("compact formatters", () => {
    expect(formatTokensPerSecondShort(null)).toBe("—");
    expect(formatTokensPerSecondShort(999.94)).toBe("999.9 t/s");
    expect(formatTokensPerSecondShort(1500)).toBe("1.5k t/s");
    expect(formatTokensPerSecondShort(39, true)).toBe("39.0 ≈t/s");

    expect(formatUsdCompact(null)).toBe("—");
    expect(formatUsdCompact(0)).toBe("$0");
    expect(formatUsdCompact(0.0012)).toBe("$0.0012");
    expect(formatUsdCompact(1.234)).toBe("$1.23");
  });
});
