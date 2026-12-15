import { describe, expect, it } from "vitest";
import {
  CLIS,
  CLI_KEYS,
  CLI_REGISTRY,
  CLI_FILTER_ITEMS,
  CLI_FILTER_SHORT_ITEMS,
  CLI_SHORT_ITEMS,
  cliBadgeTone,
  cliBadgeToneStatic,
  cliFilterItemsWith,
  cliFromKeyOrDefault,
  cliKeysWith,
  cliLongLabel,
  cliShortLabel,
  isCliKey,
} from "../clis";

describe("constants/clis", () => {
  it("exports filter items derived from CLIS", () => {
    expect(CLI_KEYS).toEqual(["claude", "codex", "gemini", "grok"]);
    expect(CLIS.map((cli) => cli.key)).toEqual(CLI_KEYS);
    expect(CLI_FILTER_ITEMS[0]).toEqual({ key: "all", label: "全部" });
    expect(CLI_FILTER_ITEMS.map((item) => item.key)).toContain("claude");
    expect(CLI_SHORT_ITEMS).toEqual([
      { key: "claude", label: "Claude" },
      { key: "codex", label: "Codex" },
      { key: "gemini", label: "Gemini" },
      { key: "grok", label: "Grok" },
    ]);
    expect(CLI_FILTER_SHORT_ITEMS[0]).toEqual({ key: "all", label: "全部" });
    expect(CLI_FILTER_SHORT_ITEMS.slice(1)).toEqual(CLI_SHORT_ITEMS);
  });

  it("keeps all four CLIs in the gateway capabilities", () => {
    const gatewayCapabilities = {
      gateway: true,
      provider: true,
      logs: true,
      usage: true,
      pricing: true,
    };
    for (const cliKey of CLI_KEYS) {
      expect(CLI_REGISTRY.find((cli) => cli.key === cliKey)?.capabilities).toEqual(
        gatewayCapabilities
      );
    }
    expect(cliKeysWith("provider")).toEqual(["claude", "codex", "gemini", "grok"]);
    expect(cliFilterItemsWith("usage").map((item) => item.key)).toEqual([
      "all",
      "claude",
      "codex",
      "gemini",
      "grok",
    ]);
  });

  it("handles key and label helpers", () => {
    expect(isCliKey("claude")).toBe(true);
    expect(isCliKey("grok")).toBe(true);
    expect(isCliKey("not-a-cli")).toBe(false);
    expect(isCliKey(123)).toBe(false);

    expect(cliLongLabel("codex")).toBe("Codex");
    expect(cliLongLabel("unknown-cli")).toBe("unknown-cli");

    expect(cliFromKeyOrDefault(null).key).toBe("claude");
    expect(cliFromKeyOrDefault("not-a-cli").key).toBe("claude");
    expect(cliFromKeyOrDefault("gemini").key).toBe("gemini");


    expect(cliShortLabel("claude")).toBe("Claude");
    expect(cliShortLabel("codex")).toBe("Codex");
    expect(cliShortLabel("gemini")).toBe("Gemini");
    expect(cliShortLabel("grok")).toBe("Grok");
    expect(cliShortLabel("other")).toBe("other");

    expect(cliBadgeTone("claude")).toContain("bg-surface-inset");
    expect(cliBadgeTone("claude")).toContain("border-line-subtle");
    expect(cliBadgeTone("claude")).toContain("group-hover:bg-surface-panel");
    expect(cliBadgeTone("codex")).toContain("bg-surface-inset");
    expect(cliBadgeTone("gemini")).toContain("bg-surface-inset");
    expect(cliBadgeTone("unknown")).toContain("bg-surface-inset");
    expect(cliBadgeTone("unknown")).not.toContain("group-hover");

    expect(cliBadgeToneStatic("claude")).toContain("bg-surface-inset");
    expect(cliBadgeToneStatic("claude")).toContain("border-line-subtle");
    expect(cliBadgeToneStatic("claude")).not.toContain("group-hover");
    expect(cliBadgeToneStatic("unknown")).toContain("bg-surface-inset");
  });
});
