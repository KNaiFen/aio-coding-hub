import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ReleaseNotesMarkdown } from "../ReleaseNotesMarkdown";

it("renders release headings, nested changes, a migration snippet and safe links", () => {
  const markdown = [
    "## What's Changed",
    "- **Fixed** request logs in [#42](https://github.com/example/app/pull/42)",
    "  - Keep `snapshot_id` for pagination",
    "",
    "3. Update the client",
    "4. Restart the gateway",
    "",
    "> *Note:* Local settings are preserved.",
    "---",
    "```sh",
    "aio --version",
    "```",
    "",
    "Questions? [Email us](mailto:release@example.com)",
    "<b>Plain text</b>",
  ].join("\n");

  render(<ReleaseNotesMarkdown markdown={markdown} />);

  expect(screen.getByRole("heading", { level: 2, name: "What's Changed" })).toBeInTheDocument();
  expect(screen.getByText("Fixed").tagName).toBe("STRONG");
  expect(screen.getByText("snapshot_id").closest("ul")?.parentElement?.tagName).toBe("LI");
  expect(screen.getByText("Update the client").closest("ol")).toHaveAttribute("start", "3");
  expect(screen.getByText("Note:").closest("blockquote")).not.toBeNull();
  expect(screen.getByRole("separator")).toBeInTheDocument();
  expect(screen.getByText("aio --version").parentElement?.tagName).toBe("PRE");
  expect(screen.getByRole("link", { name: "#42" })).toHaveAttribute(
    "href", "https://github.com/example/app/pull/42"
  );
  expect(screen.getByRole("link", { name: "Email us" })).toHaveAttribute(
    "href", "mailto:release@example.com"
  );
  expect(screen.getByText(/<b>Plain text<\/b>/)).toBeInTheDocument();
});
