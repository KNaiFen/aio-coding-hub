import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { Sidebar } from "../Sidebar";

describe("ui/Sidebar", () => {
  it("renders eight links in the three navigation groups", () => {
    render(
      <MemoryRouter initialEntries={["/gateway"]}>
        <Sidebar />
      </MemoryRouter>
    );

    for (const [group, paths] of [
      ["MAIN", ["/", "/providers"]],
      ["OBSERVE", ["/usage", "/logs", "/console"]],
      ["CONFIG", ["/gateway", "/iq-tests", "/settings"]],
    ] as const) {
      const region = screen.getByRole("region", { name: group });
      expect(within(region).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
        paths
      );
    }
    expect(screen.getByRole("link", { name: "网关策略" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps the gateway navigation label when collapsed without a second status", () => {
    render(
      <MemoryRouter>
        <Sidebar collapsed />
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: "网关策略" })).toHaveAttribute("title", "网关策略");
    expect(screen.getByRole("link", { name: "智商测试" })).toHaveAttribute("title", "智商测试");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
