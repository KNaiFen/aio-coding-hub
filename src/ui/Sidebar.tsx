import { NavLink } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import { Activity, Boxes, FileText, Network, Settings2, Terminal, TrendingDown } from "lucide-react";
import { cn } from "../utils/cn";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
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
      { to: "/", label: "首页", icon: Activity },
      { to: "/providers", label: "供应商", icon: Boxes },
    ],
  },
  {
    id: "observe",
    label: "OBSERVE",
    items: [
      { to: "/usage", label: "用量", icon: TrendingDown },
      { to: "/logs", label: "请求日志", icon: FileText },
      { to: "/console", label: "控制台", icon: Terminal },
    ],
  },
  {
    id: "config",
    label: "CONFIG",
    items: [
      { to: "/gateway", label: "网关策略", icon: Network },
      { to: "/settings", label: "设置", icon: Settings2 },
    ],
  },
];

export type SidebarProps = {
  className?: string;
  collapsed?: boolean;
};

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

export function Sidebar({ className, collapsed = false }: SidebarProps) {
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
    </aside>
  );
}

export { NAV_SECTIONS };
export type { NavItem, NavSection };
