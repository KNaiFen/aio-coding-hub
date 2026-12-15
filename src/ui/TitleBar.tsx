import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Monitor, Moon, PanelLeftClose, PanelLeftOpen, Sun } from "lucide-react";
import { AIO_REPO_URL } from "../constants/urls";
import { useDevPreviewData } from "../hooks/useDevPreviewData";
import { openReleasesUrl, useGatewayStatus } from "../hooks/useGatewayStatus";
import { useTheme } from "../hooks/useTheme";
import { updateDialogSetOpen } from "../hooks/useUpdateMeta";
import { openDesktopUrl } from "../services/desktop/opener";
import {
  closeDesktopWindow,
  isDesktopWindowMaximized,
  minimizeDesktopWindow,
  subscribeDesktopWindowMaximized,
  toggleMaximizeDesktopWindow,
} from "../services/desktop/windowControls";
import { cn } from "../utils/cn";
import { isMacRuntime, isWindowsRuntime } from "../utils/platform";

const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

export type TitleBarProps = {
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onGatewayStatusClick?: () => void;
  showWindowControls?: boolean;
  className?: string;
};

export function TitleBar({
  sidebarCollapsed = false,
  onToggleSidebar,
  onGatewayStatusClick,
  showWindowControls,
  className,
}: TitleBarProps) {
  const {
    gatewayAvailable,
    statusText,
    portText,
    listenAddr,
    isGatewayRunning,
    isGatewayStopped,
    hasUpdate,
    isPortable,
  } = useGatewayStatus();
  const { theme, setTheme } = useTheme();
  const devPreview = useDevPreviewData();

  const isMac = isMacRuntime();
  const showControls = showWindowControls ?? isWindowsRuntime();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!showControls) return;

    let active = true;
    let unlisten: (() => void) | undefined;

    void isDesktopWindowMaximized().then((maximized) => {
      if (active) {
        setIsMaximized(maximized);
      }
    });

    void subscribeDesktopWindowMaximized((maximized) => {
      if (active) {
        setIsMaximized(maximized);
      }
    }).then((dispose) => {
      if (active) {
        unlisten = dispose;
      } else {
        dispose();
      }
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [showControls]);

  const gatewayAriaLabel = `网关状态：${statusText}，端口 ${portText}`;
  const gatewayTitle =
    (isGatewayRunning && listenAddr ? `网关状态：${statusText}（${listenAddr}）` : gatewayAriaLabel) +
    (onGatewayStatusClick ? "，点击打开网关策略" : "");
  const GatewayStatus = onGatewayStatusClick ? "button" : "div";
  const gatewayDisplayText = isGatewayRunning
    ? "网关已开启"
    : isGatewayStopped
      ? "网关已关闭"
      : gatewayAvailable === "checking"
        ? "网关检查中"
        : gatewayAvailable === "unavailable"
          ? "网关不可用"
          : `网关${statusText}`;

  const repoLinkLabel = hasUpdate
    ? isPortable && !devPreview.enabled
      ? "AIO Coding Hub GitHub：发现新版本，打开下载页"
      : "AIO Coding Hub GitHub：发现新版本，打开更新对话框"
    : "AIO Coding Hub GitHub 仓库";
  const repoLinkTitle = hasUpdate
    ? isPortable && !devPreview.enabled
      ? "发现新版本（portable：打开下载页）"
      : "发现新版本（点击更新）"
    : "AIO Coding Hub GitHub 仓库";

  function handleRepoClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (hasUpdate) {
      if (isPortable && !devPreview.enabled) {
        openReleasesUrl().catch(() => {});
        return;
      }
      updateDialogSetOpen(true);
      return;
    }
    openDesktopUrl(AIO_REPO_URL).catch(() => {});
  }

  async function handleToggleMaximize() {
    await toggleMaximizeDesktopWindow();
    const maximized = await isDesktopWindowMaximized();
    setIsMaximized(maximized);
  }

  const sidebarToggleLabel = sidebarCollapsed ? "展开侧边栏" : "折叠侧边栏";

  return (
    <header
      data-tauri-drag-region
      className={cn(
        "flex h-[38px] shrink-0 select-none items-center justify-between border-b border-line-subtle bg-titlebar",
        className
      )}
    >
      <div
        data-tauri-drag-region
        className={cn("flex h-full min-w-0 items-center gap-2", isMac ? "pl-[76px]" : "pl-3")}
      >
        <div data-tauri-drag-region className="flex items-center gap-2">
          <div className="h-[18px] w-[18px] shrink-0 overflow-hidden rounded-[5px] border border-line-subtle">
            <img src="/logo.jpg" alt="AIO Logo" className="h-full w-full object-cover" />
          </div>
          <span
            data-tauri-drag-region
            className="truncate text-[12.5px] font-semibold tracking-tight text-foreground"
          >
            AIO Coding Hub
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarToggleLabel}
          aria-expanded={!sidebarCollapsed}
          title={sidebarToggleLabel}
          className={cn(
            "inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors",
            "hover:bg-state-hover hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          )}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      <div data-tauri-drag-region className="h-full flex-1" />

      <div className={cn("flex h-full shrink-0 items-center gap-2", !showControls && "pr-3")}>
        <GatewayStatus
          type={onGatewayStatusClick ? "button" : undefined}
          onClick={onGatewayStatusClick}
          className={cn(
            "inline-flex h-6 items-center gap-1.5 rounded-full border border-line-subtle bg-surface-panel/85 px-2.5 text-[11px]",
            onGatewayStatusClick &&
              "cursor-pointer transition-colors hover:border-line hover:bg-state-hover/70 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          )}
          aria-label={gatewayAriaLabel}
          title={gatewayTitle}
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              isGatewayRunning
                ? "bg-emerald-500 shadow-status-dot-sm shadow-emerald-500/70"
                : isGatewayStopped
                  ? "bg-rose-500 shadow-status-dot-sm shadow-rose-500/70"
                  : gatewayAvailable === "checking"
                    ? "bg-amber-400 shadow-status-dot-sm shadow-amber-400/70"
                    : "bg-muted-foreground/50"
            )}
          />
          <span className="whitespace-nowrap font-medium text-foreground/90">
            {gatewayDisplayText}
          </span>
          <span className="h-2.5 w-px bg-line-subtle" aria-hidden="true" />
          <span className="whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground">
            Port: {portText}
          </span>
        </GatewayStatus>

        <div
          className="inline-flex h-6 items-center gap-0.5 rounded-md border border-line-subtle bg-surface-inset p-0.5"
          aria-label="主题切换"
        >
          {THEME_OPTIONS.map((option) => {
            const isActive = theme === option.value;
            const activeColorClass =
              option.value === "light"
                ? "bg-surface-panel text-theme-option-light shadow-elevated border border-line-subtle"
                : option.value === "dark"
                  ? "bg-surface-panel text-theme-option-dark shadow-elevated border border-line-subtle"
                  : "bg-surface-panel text-theme-option-system shadow-elevated border border-line-subtle";

            return (
              <button
                key={option.value}
                type="button"
                className={cn(
                  "inline-flex h-[18px] w-[22px] items-center justify-center rounded-[4px] border border-transparent transition-colors",
                  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40",
                  isActive ? activeColorClass : "text-muted-foreground hover:text-foreground"
                )}
                aria-pressed={isActive}
                aria-label={`切换到 ${option.label} 主题`}
                title={`切换到 ${option.label} 主题`}
                onClick={() => setTheme(option.value)}
              >
                <option.icon className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <a
          href={AIO_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={repoLinkLabel}
          title={repoLinkTitle}
          onClick={handleRepoClick}
          className={cn(
            "inline-flex items-center justify-center transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
            hasUpdate
              ? "h-6 gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 text-[10px] font-bold tracking-wide text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400"
              : "h-6 w-6 rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground"
          )}
        >
          <svg
            className="h-3.5 w-3.5 shrink-0"
            fill="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
          </svg>
          {hasUpdate ? <span>NEW</span> : null}
        </a>

        {showControls ? (
          <>
            <div className="ml-0.5 h-3.5 w-px bg-line-subtle" aria-hidden="true" />
            <div className="flex h-full items-stretch">
              <button
                type="button"
                aria-label="最小化窗口"
                title="最小化"
                onClick={() => void minimizeDesktopWindow()}
                className="inline-flex h-full w-[42px] items-center justify-center text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <line x1="1" y1="5" x2="9" y2="5" stroke="currentColor" strokeWidth="1" />
                </svg>
              </button>

              <button
                type="button"
                aria-label={isMaximized ? "还原窗口" : "最大化窗口"}
                title={isMaximized ? "还原" : "最大化"}
                onClick={() => void handleToggleMaximize()}
                className="inline-flex h-full w-[42px] items-center justify-center text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40"
              >
                {isMaximized ? (
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    fill="none"
                    aria-hidden="true"
                    data-window-icon="restore"
                  >
                    <rect
                      x="1.5"
                      y="3.5"
                      width="5"
                      height="5"
                      stroke="currentColor"
                      strokeWidth="1"
                    />
                    <path
                      d="M3.5 3.5V1.5h5v5H6.5"
                      stroke="currentColor"
                      strokeWidth="1"
                    />
                  </svg>
                ) : (
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    fill="none"
                    aria-hidden="true"
                    data-window-icon="maximize"
                  >
                    <rect
                      x="1.5"
                      y="1.5"
                      width="7"
                      height="7"
                      stroke="currentColor"
                      strokeWidth="1"
                    />
                  </svg>
                )}
              </button>

              <button
                type="button"
                aria-label="关闭窗口"
                title="关闭"
                onClick={() => void closeDesktopWindow()}
                className="inline-flex h-full w-[42px] items-center justify-center text-muted-foreground transition-colors hover:bg-[#E81123] hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/40"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path
                    d="M1.5 1.5l7 7M8.5 1.5l-7 7"
                    stroke="currentColor"
                    strokeWidth="1"
                    strokeLinecap="square"
                  />
                </svg>
              </button>
            </div>
          </>
        ) : null}
      </div>
    </header>
  );
}
