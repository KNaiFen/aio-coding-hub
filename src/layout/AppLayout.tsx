import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { AppStartupStatusBanner } from "../components/app/AppStartupStatusBanner";
import { TitleBarActiveProviderChip } from "../components/app/TitleBarActiveProviderChip";
import { useUpdateDialogOpen } from "../hooks/useUpdateMeta";
import type { CliKey } from "../services/providers/providers";
import { Sidebar } from "../ui/Sidebar";
import { TitleBar } from "../ui/TitleBar";
import { TitleBarSlotContext } from "../ui/titleBarSlotContext";

const SIDEBAR_COLLAPSED_STORAGE_KEY = "aio-sidebar-collapsed";
const UpdateDialog = lazy(() =>
  import("../components/UpdateDialog").then(({ UpdateDialog }) => ({ default: UpdateDialog }))
);

function UpdateDialogSlot() {
  const open = useUpdateDialogOpen();
  return open ? (
    <Suspense fallback={null}>
      <UpdateDialog />
    </Suspense>
  ) : null;
}

function readSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(collapsed: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "true" : "false");
  } catch {
    // Best-effort persistence when storage is restricted.
  }
}

export function AppLayout() {
  const navigate = useNavigate();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readSidebarCollapsed());
  const [titleBarSlot, setTitleBarSlot] = useState<HTMLDivElement | null>(null);
  const titleBarSlotValue = useMemo(
    () => ({ managed: true, slotElement: titleBarSlot }),
    [titleBarSlot]
  );

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  }, []);

  const handleNavigateProvider = useCallback(
    (cliKey: CliKey, providerId: number | null) => {
      navigate("/providers", { state: { cliKey, providerId } });
    },
    [navigate]
  );

  return (
    <TitleBarSlotContext.Provider value={titleBarSlotValue}>
      <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-panel focus:ring-2 focus:ring-ring"
        >
          Skip to content
        </a>

        <TitleBar
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={toggleSidebarCollapsed}
          onGatewayStatusClick={() => navigate("/gateway")}
          activeProviderSlot={
            <TitleBarActiveProviderChip onNavigateProvider={handleNavigateProvider} />
          }
          pageSlotRef={setTitleBarSlot}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar collapsed={sidebarCollapsed} />

          <main
            id="main-content"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
          >
            <AppStartupStatusBanner />
            <div className="min-h-0 flex-1">
              <Outlet />
            </div>
          </main>
        </div>

        <UpdateDialogSlot />
      </div>
    </TitleBarSlotContext.Provider>
  );
}
