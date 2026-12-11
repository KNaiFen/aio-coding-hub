import { NavLink } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Boxes,
  Command,
  Cpu,
  FileText,
  ImagePlus,
  Layers,
  MessageSquare,
  Pencil,
  Puzzle,
  Settings2,
  Terminal,
  TrendingDown,
  Wrench,
} from "lucide-react";
import claudeFavicon from "../assets/brand/claude-favicon.png";
import codexLogo from "../assets/brand/codex-logo.svg";
import geminiLogo from "../assets/brand/gemini-sparkle-aurora.svg";
import grokLogo from "../assets/brand/grok-logo.svg";
import { cliShortLabel, clisWith, type CliKey } from "../constants/clis";
import { useCliProxyControls } from "../hooks/useCliProxyControls";
import { CliProxyConflictDialog } from "../components/cli-proxy/CliProxyConflictDialog";
import { Switch } from "./Switch";
import { cn } from "../utils/cn";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  theme: string;
};

type NavSection = {
  id: string;
  label: string;
  items: NavItem[];
};

const NAV_SECTIONS: NavSection[] = [
  {
    id: "main",
    label: "MAIN",
    items: [
      { to: "/", label: "首页", icon: Activity, theme: "blue" },
      { to: "/providers", label: "供应商", icon: Boxes, theme: "cyan" },
      { to: "/image-gen", label: "生图", icon: ImagePlus, theme: "pink" },
      { to: "/sessions", label: "Session 会话", icon: MessageSquare, theme: "violet" },
    ],
  },
  {
    id: "tools",
    label: "TOOLS",
    items: [
      { to: "/workspaces", label: "工作区", icon: Layers, theme: "emerald" },
      { to: "/prompts", label: "提示词", icon: Pencil, theme: "amber" },
      { to: "/mcp", label: "MCP", icon: Command, theme: "indigo" },
      { to: "/skills", label: "Skill", icon: Cpu, theme: "pink" },
      { to: "/plugins", label: "插件", icon: Puzzle, theme: "emerald" },
      { to: "/usage", label: "用量", icon: TrendingDown, theme: "orange" },
      { to: "/logs", label: "请求日志", icon: FileText, theme: "slate" },
      { to: "/cli-manager", label: "CLI 管理", icon: Wrench, theme: "sky" },
    ],
  },
  {
    id: "setting",
    label: "SETTING",
    items: [
      { to: "/console", label: "控制台", icon: Terminal, theme: "rose" },
      { to: "/settings", label: "设置", icon: Settings2, theme: "slate" },
    ],
  },
];

const NAV: NavItem[] = NAV_SECTIONS.flatMap((section) => section.items);
const CLI_PROXY_ORDER: readonly CliKey[] = ["claude", "codex", "grok", "gemini"];
const CLI_PROXY_ITEMS = [...clisWith("cliProxy")].sort(
  (left, right) => CLI_PROXY_ORDER.indexOf(left.key) - CLI_PROXY_ORDER.indexOf(right.key)
);
const CLI_PROXY_LOGOS: Record<CliKey, string> = {
  claude: claudeFavicon,
  codex: codexLogo,
  grok: grokLogo,
  gemini: geminiLogo,
};

export type SidebarProps = {
  className?: string;
  collapsed?: boolean;
};

type CliProxyState = ReturnType<typeof useCliProxyControls>;

function SidebarNavigation({ collapsed }: { collapsed: boolean }) {
  return (
    <nav
      aria-label="Main navigation"
      className={cn(
        "flex-1 min-h-0 overflow-y-auto scrollbar-thin scrollbar-overlay py-2.5",
        collapsed ? "space-y-2 px-1.5" : "space-y-3 px-2.5"
      )}
    >
      {NAV_SECTIONS.map((section, sectionIndex) => {
        const headingId = `sidebar-section-${section.id}`;

        return (
          <section key={section.id} aria-labelledby={headingId} className="space-y-1">
            {collapsed ? (
              <>
                <h2 id={headingId} className="sr-only">
                  {section.label}
                </h2>
                {sectionIndex > 0 ? (
                  <div className="mx-2 my-1 h-px bg-line-subtle" aria-hidden="true" />
                ) : null}
              </>
            ) : (
              <h2
                id={headingId}
                className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/70"
              >
                {section.label}
              </h2>
            )}

            <div className="space-y-0.5">
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  title={collapsed ? item.label : undefined}
                  aria-label={item.label}
                  className={({ isActive }) =>
                    cn(
                      "group nav-link-item relative flex items-center rounded-md text-[13px]",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/35 focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar",
                      collapsed ? "mx-auto h-8 w-9 justify-center" : "h-8 gap-2.5 px-2.5",
                      isActive
                        ? "bg-state-selected/70 text-state-selected-foreground font-semibold before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-[2.5px] before:rounded-r-full before:bg-primary"
                        : "font-medium text-sidebar-foreground/85 hover:bg-state-hover hover:text-sidebar-foreground"
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-opacity",
                          isActive
                            ? "text-primary opacity-100"
                            : "opacity-75 group-hover:opacity-100"
                        )}
                        aria-hidden="true"
                      />
                      {collapsed ? null : <span className="truncate">{item.label}</span>}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </section>
        );
      })}
    </nav>
  );
}

function CliProxyDock({
  cliProxyState,
  collapsed,
}: {
  cliProxyState: CliProxyState;
  collapsed: boolean;
}) {
  const enabledCount = CLI_PROXY_ITEMS.filter(
    ({ key }) => !!cliProxyState.cliProxyEnabled[key]
  ).length;

  return (
    <div
      className={cn(
        "shrink-0 border-t border-line-subtle",
        collapsed ? "px-1.5 py-2.5" : "px-2.5 py-2.5"
      )}
    >
      {collapsed ? null : (
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
            CLI 代理
          </span>
          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
            {enabledCount}/{CLI_PROXY_ITEMS.length}
          </span>
        </div>
      )}

      {cliProxyState.cliProxyLoading ? (
        <div className="px-1 py-2 text-center text-[10px] font-medium italic text-muted-foreground/70 animate-pulse">
          {collapsed ? "…" : "代理状态加载中…"}
        </div>
      ) : cliProxyState.cliProxyAvailable === false ? (
        <div className="px-1 py-2 text-center text-[10px] font-medium italic text-muted-foreground/70">
          {collapsed ? "—" : "代理状态不可用"}
        </div>
      ) : collapsed ? (
        <div className="flex flex-col items-center gap-1.5" aria-label="CLI 代理控制">
          {CLI_PROXY_ITEMS.map(({ key: cliKey }) => {
            const isEnabled = !!cliProxyState.cliProxyEnabled[cliKey];
            const drifted =
              isEnabled && cliProxyState.cliProxyAppliedToCurrentGateway[cliKey] === false;
            const toggling = !!cliProxyState.cliProxyToggling[cliKey];
            const switchDisabled = toggling || (!isEnabled && cliProxyState.cliProxyEnableBusy);
            const label = cliShortLabel(cliKey);

            return (
              <div
                key={cliKey}
                data-cli-key={cliKey}
                title={label}
                className={cn(
                  "relative flex w-full flex-col items-center gap-1 rounded-md border py-1 transition-colors",
                  isEnabled
                    ? "border-emerald-500/25 bg-emerald-500/5"
                    : "border-line-subtle bg-surface-inset/50"
                )}
              >
                <img
                  src={CLI_PROXY_LOGOS[cliKey]}
                  alt=""
                  aria-hidden="true"
                  className={cn(
                    "h-3.5 w-3.5 object-contain",
                    (cliKey === "codex" || cliKey === "grok") && "dark:invert"
                  )}
                />
                <Switch
                  checked={isEnabled}
                  disabled={switchDisabled}
                  onCheckedChange={(next) =>
                    cliProxyState.requestCliProxyEnabledSwitch(cliKey, next)
                  }
                  size="sm"
                  className="scale-75 border-0"
                  aria-label={`${label} 代理开关`}
                />
                {drifted ? (
                  <button
                    type="button"
                    disabled={toggling || cliProxyState.cliProxyEnableBusy}
                    onClick={() => cliProxyState.requestCliProxyEnabledSwitch(cliKey, true)}
                    className="text-[8px] font-bold text-rose-500 hover:underline"
                    aria-label={`修复 ${label} 代理`}
                    title={`修复 ${label} 代理`}
                  >
                    修复
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid w-full grid-cols-2 gap-1.5" aria-label="CLI 代理控制">
          {CLI_PROXY_ITEMS.map(({ key: cliKey }) => {
            const isEnabled = !!cliProxyState.cliProxyEnabled[cliKey];
            const drifted =
              isEnabled && cliProxyState.cliProxyAppliedToCurrentGateway[cliKey] === false;
            const toggling = !!cliProxyState.cliProxyToggling[cliKey];
            const switchDisabled = toggling || (!isEnabled && cliProxyState.cliProxyEnableBusy);
            const label = cliShortLabel(cliKey);

            return (
              <div
                key={cliKey}
                data-cli-key={cliKey}
                className={cn(
                  "relative flex min-w-0 flex-col gap-1.5 rounded-lg border px-2 py-1.5 transition-colors",
                  isEnabled
                    ? "border-emerald-500/25 bg-emerald-500/5 text-foreground"
                    : "border-line-subtle bg-surface-inset/60 text-muted-foreground"
                )}
                title={label}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <img
                      src={CLI_PROXY_LOGOS[cliKey]}
                      alt=""
                      aria-hidden="true"
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 object-contain",
                        (cliKey === "codex" || cliKey === "grok") && "dark:invert"
                      )}
                    />
                    <span className="truncate text-[11px] font-medium text-foreground/90">
                      {label}
                    </span>
                  </div>
                  {drifted ? (
                    <button
                      type="button"
                      disabled={toggling || cliProxyState.cliProxyEnableBusy}
                      onClick={() => cliProxyState.requestCliProxyEnabledSwitch(cliKey, true)}
                      className="shrink-0 text-[9px] font-semibold text-rose-500 hover:underline"
                      aria-label={`修复 ${label} 代理`}
                      title={`修复 ${label} 代理`}
                    >
                      修复
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center justify-end">
                  <Switch
                    checked={isEnabled}
                    disabled={switchDisabled}
                    onCheckedChange={(next) =>
                      cliProxyState.requestCliProxyEnabledSwitch(cliKey, next)
                    }
                    size="sm"
                    className="border-0"
                    aria-label={`${label} 代理开关`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Sidebar({ className, collapsed = false }: SidebarProps) {
  const cliProxyState = useCliProxyControls();
  const { pendingCliProxyEnablePrompt } = cliProxyState;

  return (
    <aside
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200",
        collapsed ? "w-[56px]" : "w-[216px]",
        className
      )}
    >
      <SidebarNavigation collapsed={collapsed} />

      <CliProxyDock cliProxyState={cliProxyState} collapsed={collapsed} />

      <CliProxyConflictDialog
        prompt={pendingCliProxyEnablePrompt}
        onCancel={cliProxyState.cancelPendingCliProxyEnable}
        onConfirm={cliProxyState.confirmPendingCliProxyEnable}
      />
    </aside>
  );
}

export { NAV, NAV_SECTIONS };
export type { NavItem, NavSection };
