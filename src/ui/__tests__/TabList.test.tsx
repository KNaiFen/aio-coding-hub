import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TabList } from "../TabList";

describe("ui/TabList", () => {
  const defaultItems = [
    { key: "tab1", label: "Tab One" },
    { key: "tab2", label: "Tab Two" },
    { key: "tab3", label: "Tab Three" },
  ] as const;

  it("renders a tablist with all tab items", () => {
    render(
      <TabList ariaLabel="test tabs" items={[...defaultItems]} value="tab1" onChange={() => {}} />
    );
    expect(screen.getByRole("tablist")).toHaveAttribute("aria-label", "test tabs");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getByText("Tab One")).toBeInTheDocument();
    expect(screen.getByText("Tab Two")).toBeInTheDocument();
    expect(screen.getByText("Tab Three")).toBeInTheDocument();
  });

  it("marks the active tab with aria-selected=true", () => {
    render(<TabList ariaLabel="tabs" items={[...defaultItems]} value="tab2" onChange={() => {}} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[2]).toHaveAttribute("aria-selected", "false");
  });

  it("calls onChange with the clicked tab key", () => {
    const onChange = vi.fn();
    render(<TabList ariaLabel="tabs" items={[...defaultItems]} value="tab1" onChange={onChange} />);
    fireEvent.click(screen.getByText("Tab Three"));
    expect(onChange).toHaveBeenCalledWith("tab3");
  });

  it("disables individual tabs", () => {
    const onChange = vi.fn();
    const items = [
      { key: "a", label: "A" },
      { key: "b", label: "B", disabled: true },
    ];
    render(<TabList ariaLabel="tabs" items={items} value="a" onChange={onChange} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs[1]).toBeDisabled();
    fireEvent.click(tabs[1]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("applies active and inactive tab classes", () => {
    render(<TabList ariaLabel="tabs" items={[...defaultItems]} value="tab1" onChange={() => {}} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs[0]).toHaveClass("bg-surface-panel", "text-foreground", "border-line-subtle");
    expect(tabs[1]).not.toHaveClass("bg-surface-panel");
  });

  it("keeps the default size compact and uses semantic container tokens", () => {
    render(<TabList ariaLabel="tabs" items={[...defaultItems]} value="tab1" onChange={() => {}} />);

    expect(screen.getByRole("tablist")).toHaveClass(
      "rounded-lg",
      "border-line-subtle",
      "bg-surface-inset"
    );
    expect(screen.getByRole("tab", { name: "Tab One" })).toHaveClass(
      "text-xs",
      "px-2.5",
      "py-1",
      "rounded-md"
    );
    expect(screen.getByRole("tab", { name: "Tab One" })).not.toHaveClass("text-base");
  });

  it("renders the compact variant with semantic borders and equal columns", () => {
    render(
      <TabList
        ariaLabel="compact tabs"
        items={[...defaultItems]}
        value="tab1"
        onChange={() => {}}
        variant="compact"
      />
    );

    expect(screen.getByRole("tablist")).toHaveClass(
      "grid",
      "rounded-lg",
      "border-line-subtle",
      "bg-surface-inset"
    );
    expect(screen.getByRole("tablist")).toHaveStyle({
      gridTemplateColumns: "repeat(3, 1fr)",
    });
    expect(screen.getByRole("tab", { name: "Tab One" })).toHaveClass(
      "border-line-subtle",
      "bg-surface-panel"
    );
  });

  it("renders the underline variant without box backgrounds and supports keyboard navigation", () => {
    const onChange = vi.fn();
    render(
      <TabList
        ariaLabel="underline tabs"
        items={[...defaultItems]}
        value="tab1"
        onChange={onChange}
        variant="underline"
        buttonClassName="underline-btn"
      />
    );

    const tablist = screen.getByRole("tablist", { name: "underline tabs" });
    expect(tablist).toHaveClass("border-b", "border-line-subtle");
    expect(tablist).not.toHaveClass("bg-surface-inset");

    const activeTab = screen.getByRole("tab", { name: "Tab One" });
    const inactiveTab = screen.getByRole("tab", { name: "Tab Two" });
    expect(activeTab).toHaveAttribute("aria-selected", "true");
    expect(activeTab).toHaveClass(
      "text-foreground",
      "font-semibold",
      "after:bg-primary",
      "underline-btn"
    );
    expect(activeTab).not.toHaveClass("bg-surface-panel");
    expect(inactiveTab).toHaveClass("text-muted-foreground", "underline-btn");

    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("tab2");

    fireEvent.keyDown(tablist, { key: "End" });
    expect(onChange).toHaveBeenCalledWith("tab3");
  });

  it("supports keyboard tab navigation", () => {
    const onChange = vi.fn();
    render(<TabList ariaLabel="tabs" items={[...defaultItems]} value="tab2" onChange={onChange} />);

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("tab3");

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(onChange).toHaveBeenCalledWith("tab1");
  });

  it("merges custom className on the container", () => {
    render(
      <TabList
        ariaLabel="tabs"
        items={[...defaultItems]}
        value="tab1"
        onChange={() => {}}
        className="my-tabs"
      />
    );
    expect(screen.getByRole("tablist")).toHaveClass("my-tabs");
  });

  it("merges buttonClassName on tab buttons", () => {
    render(
      <TabList
        ariaLabel="tabs"
        items={[...defaultItems]}
        value="tab1"
        onChange={() => {}}
        buttonClassName="btn-extra"
      />
    );
    const tabs = screen.getAllByRole("tab");
    tabs.forEach((tab) => {
      expect(tab).toHaveClass("btn-extra");
    });
  });
});
