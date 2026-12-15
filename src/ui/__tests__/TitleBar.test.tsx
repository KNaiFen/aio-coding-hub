import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AIO_RELEASES_URL, AIO_REPO_URL } from "../../constants/urls";
import type { GatewayMeta } from "../../hooks/useGatewayMeta";
import { tauriOpenUrl } from "../../test/mocks/tauri";
import { TitleBar } from "../TitleBar";

const gatewayMetaRef = vi.hoisted<{ current: GatewayMeta }>(() => ({
  current: { gatewayAvailable: "checking", gateway: null, preferredPort: 37123 },
}));

const updateMetaRef = vi.hoisted(() => ({
  current: {
    about: null,
    updateCandidate: null,
    checkingUpdate: false,
    dialogOpen: false,
    installingUpdate: false,
    installError: null,
    installTotalBytes: null,
    installDownloadedBytes: 0,
  } as any,
}));

const updateDialogSetOpenMock = vi.hoisted(() => vi.fn());
const devPreviewRef = vi.hoisted(() => ({
  current: { enabled: false, setEnabled: vi.fn(), toggle: vi.fn() } as any,
}));
const themeRef = vi.hoisted(() => ({
  current: { theme: "system", resolvedTheme: "light", setTheme: vi.fn() } as any,
}));

const windowControlMocks = vi.hoisted(() => ({
  minimize: vi.fn().mockResolvedValue(undefined),
  toggleMaximize: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  isMaximized: vi.fn().mockResolvedValue(false),
  subscribeMaximized: vi.fn().mockResolvedValue(() => {}),
}));

const platformMocks = vi.hoisted(() => ({
  isWindows: false,
  isMac: false,
}));

vi.mock("../../hooks/useGatewayMeta", () => ({
  useGatewayMeta: () => gatewayMetaRef.current,
}));

vi.mock("../../hooks/useUpdateMeta", () => ({
  useUpdateMeta: () => updateMetaRef.current,
  updateDialogSetOpen: updateDialogSetOpenMock,
}));

vi.mock("../../hooks/useDevPreviewData", () => ({
  useDevPreviewData: () => devPreviewRef.current,
}));

vi.mock("../../hooks/useTheme", () => ({
  useTheme: () => themeRef.current,
}));

vi.mock("../../services/desktop/windowControls", () => ({
  minimizeDesktopWindow: windowControlMocks.minimize,
  toggleMaximizeDesktopWindow: windowControlMocks.toggleMaximize,
  closeDesktopWindow: windowControlMocks.close,
  isDesktopWindowMaximized: windowControlMocks.isMaximized,
  subscribeDesktopWindowMaximized: windowControlMocks.subscribeMaximized,
}));

vi.mock("../../utils/platform", () => ({
  isWindowsRuntime: () => platformMocks.isWindows,
  isMacRuntime: () => platformMocks.isMac,
}));

describe("ui/TitleBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    platformMocks.isWindows = false;
    platformMocks.isMac = false;
    windowControlMocks.isMaximized.mockResolvedValue(false);
    windowControlMocks.subscribeMaximized.mockResolvedValue(() => {});
    devPreviewRef.current = { enabled: false, setEnabled: vi.fn(), toggle: vi.fn() };
    themeRef.current = { theme: "system", resolvedTheme: "light", setTheme: vi.fn() };
    gatewayMetaRef.current = { gatewayAvailable: "checking", gateway: null, preferredPort: 37123 };
    updateMetaRef.current = {
      about: null,
      updateCandidate: null,
      checkingUpdate: false,
      dialogOpen: false,
      installingUpdate: false,
      installError: null,
      installTotalBytes: null,
      installDownloadedBytes: 0,
    };
  });

  it("renders gateway checking, stopped, running, and unavailable states", () => {
    const { rerender } = render(<TitleBar />);

    let gatewayStatus = screen.getByLabelText("网关状态：检查中，端口 —");
    expect(gatewayStatus.tagName).toBe("DIV");
    expect(gatewayStatus).toHaveAttribute("title", "网关状态：检查中，端口 —");
    expect(within(gatewayStatus).getByText("网关检查中")).toBeInTheDocument();
    expect(screen.getByText("Port: —")).toBeInTheDocument();
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();

    gatewayMetaRef.current = {
      gatewayAvailable: "available",
      gateway: { running: false, port: null, listen_addr: null, base_url: null },
      preferredPort: 37123,
    };
    rerender(<TitleBar />);
    gatewayStatus = screen.getByLabelText("网关状态：已停止，端口 37123");
    expect(within(gatewayStatus).getByText("网关已关闭")).toBeInTheDocument();
    expect(screen.getByText("Port: 37123")).toBeInTheDocument();

    gatewayMetaRef.current = {
      gatewayAvailable: "available",
      gateway: { running: true, port: 37124, listen_addr: "0.0.0.0:37124", base_url: null },
      preferredPort: 37123,
    };
    rerender(<TitleBar />);
    gatewayStatus = screen.getByLabelText("网关状态：运行中，端口 37124");
    expect(gatewayStatus).toHaveAttribute("title", "网关状态：运行中（0.0.0.0:37124）");
    expect(within(gatewayStatus).getByText("网关已开启")).toBeInTheDocument();
    expect(screen.getByText("Port: 37124")).toBeInTheDocument();

    gatewayMetaRef.current = {
      gatewayAvailable: "unavailable",
      gateway: null,
      preferredPort: 37123,
    };
    rerender(<TitleBar />);
    gatewayStatus = screen.getByLabelText("网关状态：不可用，端口 —");
    expect(within(gatewayStatus).getByText("网关不可用")).toBeInTheDocument();
  });

  it("opens gateway policy when the status pill is actionable", () => {
    gatewayMetaRef.current = {
      gatewayAvailable: "available",
      gateway: { running: true, port: 37124, listen_addr: "[::]:37124", base_url: null },
      preferredPort: 37123,
    };
    const onGatewayStatusClick = vi.fn();
    render(<TitleBar onGatewayStatusClick={onGatewayStatusClick} />);

    const button = screen.getByRole("button", { name: "网关状态：运行中，端口 37124" });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("title", "网关状态：运行中（[::]:37124），点击打开网关策略");
    fireEvent.click(button);
    expect(onGatewayStatusClick).toHaveBeenCalledOnce();
  });

  it("switches theme across light, dark, and system modes", () => {
    const setTheme = vi.fn();
    themeRef.current = { theme: "system", resolvedTheme: "light", setTheme };

    render(<TitleBar />);

    const themeSwitcher = screen.getByLabelText("主题切换");
    const icons = themeSwitcher.querySelectorAll("svg");

    expect(screen.getByRole("button", { name: /切换到 System 主题/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(within(themeSwitcher).queryByText("Light")).not.toBeInTheDocument();
    expect(within(themeSwitcher).queryByText("Dark")).not.toBeInTheDocument();
    expect(within(themeSwitcher).queryByText("System")).not.toBeInTheDocument();
    expect(Array.from(icons).every((icon) => icon.getAttribute("aria-hidden") === "true")).toBe(
      true
    );

    fireEvent.click(screen.getByRole("button", { name: /切换到 Light 主题/ }));
    expect(setTheme).toHaveBeenCalledWith("light");

    fireEvent.click(screen.getByRole("button", { name: /切换到 Dark 主题/ }));
    expect(setTheme).toHaveBeenCalledWith("dark");

    fireEvent.click(screen.getByRole("button", { name: /切换到 System 主题/ }));
    expect(setTheme).toHaveBeenCalledWith("system");
  });

  it("handles GitHub repo link and desktop vs portable update behavior", async () => {
    vi.mocked(tauriOpenUrl).mockResolvedValue(undefined as never);

    const { rerender } = render(<TitleBar />);

    const repoLink = screen.getByRole("link", { name: "AIO Coding Hub GitHub 仓库" });
    expect(repoLink).toHaveAttribute("href", AIO_REPO_URL);

    fireEvent.click(repoLink);
    await waitFor(() => {
      expect(tauriOpenUrl).toHaveBeenCalledWith(AIO_REPO_URL);
    });

    updateMetaRef.current = {
      ...updateMetaRef.current,
      about: { run_mode: "desktop" },
      updateCandidate: { version: "1.0.0" },
    };
    rerender(<TitleBar />);

    const desktopUpdateLink = screen.getByRole("link", {
      name: "AIO Coding Hub GitHub：发现新版本，打开更新对话框",
    });
    expect(screen.getByText("NEW")).toBeInTheDocument();
    fireEvent.click(desktopUpdateLink);
    expect(updateDialogSetOpenMock).toHaveBeenCalledWith(true);

    updateMetaRef.current = {
      ...updateMetaRef.current,
      about: { run_mode: "portable" },
      updateCandidate: { version: "1.0.0" },
    };
    vi.mocked(tauriOpenUrl).mockRejectedValueOnce(new Error("boom"));
    const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null as any);
    rerender(<TitleBar />);

    const portableUpdateLink = screen.getByRole("link", {
      name: "AIO Coding Hub GitHub：发现新版本，打开下载页",
    });
    fireEvent.click(portableUpdateLink);

    await waitFor(() => {
      expect(tauriOpenUrl).toHaveBeenCalledWith(AIO_RELEASES_URL);
      expect(windowOpen).toHaveBeenCalledWith(AIO_RELEASES_URL, "_blank", "noopener,noreferrer");
    });

    devPreviewRef.current = { enabled: true, setEnabled: vi.fn(), toggle: vi.fn() };
    rerender(<TitleBar />);
    fireEvent.click(
      screen.getByRole("link", { name: "AIO Coding Hub GitHub：发现新版本，打开更新对话框" })
    );
    expect(updateDialogSetOpenMock).toHaveBeenCalledTimes(2);
    windowOpen.mockRestore();
  });

  it("toggles sidebar collapse state and updates aria attributes", () => {
    const onToggleSidebar = vi.fn();
    const { rerender } = render(
      <TitleBar sidebarCollapsed={false} onToggleSidebar={onToggleSidebar} />
    );

    const collapseBtn = screen.getByRole("button", { name: "折叠侧边栏" });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(collapseBtn);
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);

    rerender(<TitleBar sidebarCollapsed={true} onToggleSidebar={onToggleSidebar} />);
    const expandBtn = screen.getByRole("button", { name: "展开侧边栏" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("reserves macOS traffic-light safe area and hides Windows controls on macOS", () => {
    platformMocks.isMac = true;
    render(<TitleBar />);

    expect(screen.queryByRole("button", { name: "最小化窗口" })).not.toBeInTheDocument();
    expect(
      screen.getByText("AIO Coding Hub").closest("div[data-tauri-drag-region]")?.parentElement
    ).toHaveClass("pl-[76px]");
  });

  it("renders Windows controls, triggers window actions, and syncs maximize/restore icon", async () => {
    platformMocks.isWindows = true;
    let resizeListener: ((maximized: boolean) => void) | undefined;
    windowControlMocks.isMaximized.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    windowControlMocks.subscribeMaximized.mockImplementationOnce(async (listener) => {
      resizeListener = listener;
      return vi.fn();
    });

    render(<TitleBar />);

    const minimizeBtn = screen.getByRole("button", { name: "最小化窗口" });
    const maximizeBtn = screen.getByRole("button", { name: "最大化窗口" });
    const closeBtn = screen.getByRole("button", { name: "关闭窗口" });

    expect(maximizeBtn.querySelector('[data-window-icon="maximize"]')).toBeInTheDocument();

    fireEvent.click(minimizeBtn);
    expect(windowControlMocks.minimize).toHaveBeenCalledTimes(1);

    fireEvent.click(closeBtn);
    expect(windowControlMocks.close).toHaveBeenCalledTimes(1);

    fireEvent.click(maximizeBtn);
    await waitFor(() => {
      expect(windowControlMocks.toggleMaximize).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "还原窗口" })).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: "还原窗口" }).querySelector('[data-window-icon="restore"]')
    ).toBeInTheDocument();

    resizeListener?.(false);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "最大化窗口" })).toBeInTheDocument();
    });
  });
});
