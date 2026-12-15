import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AppRoutes } from "../AppRoutes";

vi.mock("../../layout/AppLayout", async () => {
  const { Outlet } = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    AppLayout: () => (
      <div>
        <span>layout-shell</span>
        <Outlet />
      </div>
    ),
  };
});

vi.mock("../../ui/Spinner", () => ({
  Spinner: () => <div role="status">loading-route</div>,
}));

vi.mock("../../pages/HomePage", () => ({
  HomePage: () => <h1>home-route</h1>,
}));
vi.mock("../../pages/ProvidersPage", () => ({
  ProvidersPage: () => <h1>providers-route</h1>,
}));
vi.mock("../../pages/LogsPage", () => ({
  LogsPage: () => <h1>logs-route</h1>,
}));
vi.mock("../../pages/ConsolePage", () => ({
  ConsolePage: () => <h1>console-route</h1>,
}));
vi.mock("../../pages/UsagePage", () => ({
  UsagePage: () => <h1>usage-route</h1>,
}));
vi.mock("../../pages/SettingsPage", () => ({
  SettingsPage: () => <h1>settings-route</h1>,
}));
vi.mock("../../pages/GatewayPolicyPage", () => ({
  GatewayPolicyPage: () => <h1>gateway-policy-route</h1>,
}));

function renderRoute(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>
  );
}

describe("app/AppRoutes", () => {
  it.each([
    ["/", "home-route"],
    ["/providers", "providers-route"],
    ["/logs", "logs-route"],
    ["/console", "console-route"],
    ["/usage", "usage-route"],
    ["/settings/general", "settings-route"],
    ["/gateway", "gateway-policy-route"],
    ["/cli-manager", "gateway-policy-route"],
  ])("renders %s", async (path, heading) => {
    renderRoute(path);

    const headingEl = await screen.findByText(heading);
    expect(headingEl.tagName).toBe("H1");
    expect(screen.getByText("layout-shell")).toBeInTheDocument();
  });

  it.each(["/missing", "/sessions/claude/project-1/session/session-1", "/skills/market"])(
    "redirects %s to home",
    async (path) => {
      renderRoute(path);

      const headingEl = await screen.findByText("home-route");
      expect(headingEl.tagName).toBe("H1");
    }
  );
});
