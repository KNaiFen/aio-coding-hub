import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Input } from "../input";
import { Textarea } from "../textarea";

describe("text input browser assistance", () => {
  it.each([
    ["Input", Input],
    ["Textarea", Textarea],
  ] as const)("%s disables automatic edits by default and accepts overrides", (label, Field) => {
    const { rerender } = render(<Field aria-label={label} />);
    const field = screen.getByRole("textbox", { name: label });
    expect(field).toHaveAttribute("autocapitalize", "off");
    expect(field).toHaveAttribute("autocorrect", "off");
    expect(field).toHaveAttribute("spellcheck", "false");

    rerender(<Field aria-label={label} autoCapitalize="sentences" autoCorrect="on" spellCheck />);
    expect(field).toHaveAttribute("autocapitalize", "sentences");
    expect(field).toHaveAttribute("autocorrect", "on");
    expect(field).toHaveAttribute("spellcheck", "true");
  });
});
