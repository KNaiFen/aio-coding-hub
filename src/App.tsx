import type { CSSProperties } from "react";
import { Toaster } from "sonner";
import { HashRouter } from "react-router-dom";
import { AppRoutes } from "./app/AppRoutes";
import { useInitializeAppSession } from "./app/appSession";
import { AppRuntimeServices, useAppBootstrap } from "./app/useAppBootstrap";
import { useGlobalFileDropGuard } from "./app/useGlobalFileDropGuard";
import { AppMaintenanceScreen } from "./components/app/AppMaintenanceScreen";
import { closeDesktopWindow } from "./services/desktop/windowControls";
import { Spinner } from "./ui/Spinner";
import { isWindowsRuntime } from "./utils/platform";

type CssVarsStyle = CSSProperties & Record<`--toast-${string}`, string | number>;

const TOASTER_STYLE: CssVarsStyle = {
  "--toast-close-button-start": "unset",
  "--toast-close-button-end": "0",
  "--toast-close-button-transform": "translate(35%, -35%)",
};

const TOASTER_OPTIONS = {
  className: "border border-line bg-surface-panel text-foreground shadow-panel rounded-xl",
};

export default function App() {
  useInitializeAppSession();
  const { status, synchronized } = useAppBootstrap();
  useGlobalFileDropGuard();

  const inMaintenance = synchronized && status.maintenanceMode;
  const runtimeReady = synchronized && !inMaintenance && status.currentStage === "ready";
  const canRenderRoutes =
    synchronized &&
    !inMaintenance &&
    (status.currentStage === "ready" || status.currentStage === "failed");
  const isWindows = isWindowsRuntime();

  return (
    <>
      <Toaster
        richColors
        closeButton
        position="top-center"
        style={TOASTER_STYLE}
        toastOptions={TOASTER_OPTIONS}
      />
      {runtimeReady ? <AppRuntimeServices /> : null}
      {inMaintenance ? (
        <AppMaintenanceScreen status={status} />
      ) : canRenderRoutes ? (
        <HashRouter>
          <AppRoutes />
        </HashRouter>
      ) : (
        <div className="flex min-h-screen flex-col bg-background text-foreground">
          {isWindows ? (
            <div
              data-tauri-drag-region
              className="flex h-[38px] shrink-0 select-none items-center justify-between border-b border-line-subtle bg-titlebar pl-3"
            >
              <span
                data-tauri-drag-region
                className="text-[12.5px] font-semibold tracking-tight text-foreground"
              >
                AIO Coding Hub
              </span>
              <button
                type="button"
                aria-label="关闭窗口"
                title="关闭"
                onClick={() => void closeDesktopWindow()}
                className="inline-flex h-full w-[42px] items-center justify-center text-muted-foreground transition-colors hover:bg-[#E81123] hover:text-white"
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
          ) : null}
          <main className="flex flex-1 items-center justify-center">
            <Spinner />
          </main>
        </div>
      )}
    </>
  );
}
