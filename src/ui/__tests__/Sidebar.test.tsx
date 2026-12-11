import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { NAV, NAV_SECTIONS, Sidebar } from "../Sidebar";

const cliProxyMocks = vi.hoisted(() => {
  const requestCliProxyEnabledSwitch = vi.fn();
  const cancelPendingCliProxyEnable = vi.fn();
  const confirmPendingCliProxyEnable = vi.fn();

  return {
    requestCliProxyEnabledSwitch,
    cancelPendingCliProxyEnable,
    confirmPendingCliProxyEnable,
    current: {
      cliProxyLoading: false,
      cliProxyAvailable: true,
      cliProxyEnabled: { claude: true, codex: false, gemini: false, grok: false },
      cliProxyAppliedToCurrentGateway: { claude: true, codex: null, gemini: null, grok: null },
      cliProxyToggling: { claude: false, codex: false, gemini: false, grok: false },
      cliProxyEnableBusy: false,
      pendingCliProxyEnablePrompt: null,
      requestCliProxyEnabledSwitch,
      cancelPendingCliProxyEnable,
      confirmPendingCliProxyEnable,
    } as any,
  };
});

vi.mock("../../hooks/useCliProxyControls", () => ({
  useCliProxyControls: () => cliProxyMocks.current,
}));

describe("ui/Sidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cliProxyMocks.current = {
      cliProxyLoading: false,
      cliProxyAvailable: true,
      cliProxyEnabled: { claude: true, codex: false, gemini: false, grok: false },
      cliProxyAppliedToCurrentGateway: { claude: true, codex: null, gemini: null, grok: null },
      cliProxyToggling: { claude: false, codex: false, gemini: false, grok: false },
      cliProxyEnableBusy: false,
      pendingCliProxyEnablePrompt: null,
      requestCliProxyEnabledSwitch: cliProxyMocks.requestCliProxyEnabledSwitch,
      cancelPendingCliProxyEnable: cliProxyMocks.cancelPendingCliProxyEnable,
      confirmPendingCliProxyEnable: cliProxyMocks.confirmPendingCliProxyEnable,
    };
  });

  it("renders grouped navigation sections and keeps navigation exports compatible", () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );

    expect(screen.getByRole("heading", { name: "MAIN" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "TOOLS" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SETTING" })).toBeInTheDocument();
    expect(
      NAV_SECTIONS.map((section) => [section.label, section.items.map((item) => item.to)])
    ).toEqual([
      ["MAIN", ["/", "/providers", "/image-gen", "/sessions"]],
      [
        "TOOLS",
        [
          "/workspaces",
          "/prompts",
          "/mcp",
          "/skills",
          "/plugins",
          "/usage",
          "/logs",
          "/cli-manager",
        ],
      ],
      ["SETTING", ["/console", "/settings"]],
    ]);
    expect(NAV.map((item) => item.to)).toEqual(
      NAV_SECTIONS.flatMap((section) => section.items.map((item) => item.to))
    );

    for (const item of NAV) {
      expect(screen.getByRole("link", { name: item.label })).toBeInTheDocument();
    }
  });

  it("supports collapsed and expanded widths while keeping accessible navigation and proxy controls", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <Sidebar collapsed={false} />
      </MemoryRouter>
    );

    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-[216px]");
    expect(aside).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByText("CLI 代理")).toBeInTheDocument();
    expect(screen.getByText("1/4")).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <Sidebar collapsed={true} />
      </MemoryRouter>
    );

    expect(aside).toHaveClass("w-[56px]");
    expect(aside).toHaveAttribute("data-collapsed", "true");
    expect(screen.queryByText("CLI 代理")).not.toBeInTheDocument();

    for (const item of NAV) {
      const link = screen.getByRole("link", { name: item.label });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute("title", item.label);
    }

    const controls = screen.getByLabelText("CLI 代理控制");
    expect(within(controls).getAllByRole("switch")).toHaveLength(4);
  });

  it("renders all proxy switches in 2x2 grid order Claude, Codex, Grok, Gemini", () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );

    const controls = screen.getByLabelText("CLI 代理控制");
    expect(controls).toHaveClass("grid-cols-2");

    const items = Array.from(controls.querySelectorAll<HTMLElement>("[data-cli-key]"));
    expect(items.map((item) => item.dataset.cliKey)).toEqual(["claude", "codex", "grok", "gemini"]);
    expect(items.every((item) => item.querySelector("img") != null)).toBe(true);
    expect(within(controls).getAllByRole("switch")).toHaveLength(4);

    expect(screen.getByRole("switch", { name: "Claude 代理开关" })).toHaveAttribute(
      "data-state",
      "checked"
    );
    expect(screen.getByRole("switch", { name: "Codex 代理开关" })).toHaveAttribute(
      "data-state",
      "unchecked"
    );
  });

  it("forwards proxy switch requests through useCliProxyControls", () => {
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("switch", { name: "Codex 代理开关" }));
    expect(cliProxyMocks.requestCliProxyEnabledSwitch).toHaveBeenCalledWith("codex", true);

    fireEvent.click(screen.getByRole("switch", { name: "Claude 代理开关" }));
    expect(cliProxyMocks.requestCliProxyEnabledSwitch).toHaveBeenCalledWith("claude", false);

    fireEvent.click(screen.getByRole("switch", { name: "Gemini 代理开关" }));
    expect(cliProxyMocks.requestCliProxyEnabledSwitch).toHaveBeenCalledWith("gemini", true);
  });

  it("disables new proxy enables while an enable check is busy but keeps disable available", () => {
    cliProxyMocks.current = {
      ...cliProxyMocks.current,
      cliProxyEnableBusy: true,
    };

    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );

    expect(screen.getByRole("switch", { name: "Claude 代理开关" })).not.toBeDisabled();
    expect(screen.getByRole("switch", { name: "Codex 代理开关" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Grok 代理开关" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Gemini 代理开关" })).toBeDisabled();
  });

  it("shows repair for drifted proxy rows and requests enable on repair", () => {
    cliProxyMocks.current = {
      ...cliProxyMocks.current,
      cliProxyEnabled: { claude: true, codex: true, gemini: false, grok: false },
      cliProxyAppliedToCurrentGateway: { claude: true, codex: false, gemini: null, grok: null },
    };

    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "修复 Codex 代理" }));
    expect(cliProxyMocks.requestCliProxyEnabledSwitch).toHaveBeenCalledWith("codex", true);
    expect(screen.queryByRole("button", { name: "修复 Claude 代理" })).not.toBeInTheDocument();
  });

  it("keeps the CLI proxy conflict confirmation dialog in the sidebar flow", () => {
    cliProxyMocks.current = {
      ...cliProxyMocks.current,
      pendingCliProxyEnablePrompt: {
        cliKey: "gemini",
        conflicts: [
          {
            var_name: "GEMINI_API_KEY",
            source_type: "system",
            source_path: "Process Environment",
          },
        ],
      },
    };

    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("GEMINI_API_KEY")).toBeInTheDocument();
    expect(within(dialog).getByText("Process Environment")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "继续启用" }));
    expect(cliProxyMocks.confirmPendingCliProxyEnable).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(cliProxyMocks.cancelPendingCliProxyEnable).toHaveBeenCalledTimes(1);
  });
});
