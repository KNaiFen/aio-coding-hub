import React from "react";
import ReactDOM from "react-dom/client";
import type { Root } from "react-dom/client";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import "./styles/globals.css";
import { installGlobalErrorReporting } from "./services/frontendErrorReporter";
import { isTrayProviderMiniWindow } from "./tray/windowMode";

export async function renderApp(rootElement: HTMLElement): Promise<Root> {
  const [{ default: App }, { QueryClientProvider }, { queryClient }] = await Promise.all([
    import("./App"),
    import("@tanstack/react-query"),
    import("./query/queryClient"),
  ]);
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </QueryClientProvider>
    </React.StrictMode>
  );
  return root;
}

export async function renderTrayProviderMini(rootElement: HTMLElement): Promise<Root> {
  const { TrayProviderMiniApp } = await import("./tray/TrayProviderMiniApp");
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <AppErrorBoundary>
        <TrayProviderMiniApp />
      </AppErrorBoundary>
    </React.StrictMode>
  );
  return root;
}

installGlobalErrorReporting();

const rootElement = document.getElementById("root") as HTMLElement;
const trayProviderMiniWindow = isTrayProviderMiniWindow(window.location.search);
document.documentElement.classList.toggle("tray-provider-mini-window", trayProviderMiniWindow);
export const appRoot = trayProviderMiniWindow
  ? renderTrayProviderMini(rootElement)
  : renderApp(rootElement);
