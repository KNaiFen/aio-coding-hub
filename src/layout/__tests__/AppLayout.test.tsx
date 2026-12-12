import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppLayout } from "../AppLayout";
import { updateDialogSetOpen } from "../../hooks/useUpdateMeta";

vi.mock("../../components/UpdateDialog", () => ({
  UpdateDialog: () => <div data-testid="update-dialog">update-dialog</div>,
}));

vi.mock("../../components/app/AppStartupStatusBanner", () => ({
  AppStartupStatusBanner: () => <div data-testid="startup-banner">startup-banner</div>,
}));

vi.mock("../../ui/Sidebar", () => ({
  Sidebar: ({ collapsed }: { collapsed?: boolean }) => (
    <aside data-testid="sidebar" data-collapsed={collapsed ? "true" : "false"}>
      sidebar
    </aside>
  ),
}));

vi.mock("../../ui/TitleBar", () => ({
  TitleBar: ({
    sidebarCollapsed,
    onToggleSidebar,
  }: {
    sidebarCollapsed?: boolean;
    onToggleSidebar?: () => void;
  }) => (
    <header
      data-testid="titlebar"
      data-tauri-drag-region
      data-sidebar-collapsed={sidebarCollapsed ? "true" : "false"}
    >
      <button type="button" onClick={onToggleSidebar}>
        toggle-sidebar
      </button>
    </header>
  ),
}));

describe("layout/AppLayout", () => {
  beforeEach(() => {
    window.localStorage.clear();
    updateDialogSetOpen(false);
  });

  function renderAt(pathname: string) {
    render(
      <MemoryRouter initialEntries={[pathname]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="*" element={<div data-testid="outlet-content">outlet-content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }

  it("renders the layout and mounts UpdateDialog only while it is open", async () => {
    renderAt("/");

    expect(screen.getByTestId("titlebar")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar")).toBeInTheDocument();
    expect(screen.queryByTestId("update-dialog")).not.toBeInTheDocument();
    act(() => updateDialogSetOpen(true));
    expect(await screen.findByTestId("update-dialog")).toBeInTheDocument();
    act(() => updateDialogSetOpen(false));
    expect(screen.queryByTestId("update-dialog")).not.toBeInTheDocument();
    expect(document.querySelector("[data-tauri-drag-region]")).toBeInTheDocument();
  });

  it("allocates the Outlet the remaining height below the startup banner", () => {
    renderAt("/settings");

    const main = document.querySelector("#main-content");
    const outletContainer = screen.getByTestId("outlet-content").parentElement;

    expect(main).toHaveClass("flex", "flex-col", "min-h-0", "min-w-0", "flex-1");
    expect(screen.getByTestId("startup-banner").parentElement).toBe(main);
    expect(outletContainer?.parentElement).toBe(main);
    expect(outletContainer).toHaveClass("min-h-0", "flex-1");
  });

  it("toggles sidebar collapse state and persists it to localStorage", () => {
    window.localStorage.setItem("aio-sidebar-collapsed", "true");
    renderAt("/");

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "true");
    expect(screen.getByTestId("titlebar")).toHaveAttribute("data-sidebar-collapsed", "true");

    fireEvent.click(screen.getByRole("button", { name: "toggle-sidebar" }));

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByTestId("titlebar")).toHaveAttribute("data-sidebar-collapsed", "false");
    expect(window.localStorage.getItem("aio-sidebar-collapsed")).toBe("false");
  });
});
