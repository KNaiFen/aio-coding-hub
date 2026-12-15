import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProviderTestDialog } from "../ProviderTestDialog";

const provider = {
  name: "Test Provider",
  availability_test_model: "configured-model",
  claude_models: {},
  model_mapping: { default_model: null, exact: {} },
};

describe("ProviderTestDialog", () => {
  it("treats model and prompt hints as placeholders and submits null for blank inputs", () => {
    const onConfirm = vi.fn();
    render(<ProviderTestDialog provider={provider} onConfirm={onConfirm} onClose={vi.fn()} />);

    const model = screen.getByLabelText("模型");
    expect(model).toHaveAttribute("placeholder", "configured-model");
    expect(model).toHaveValue("");
    fireEvent.change(screen.getByLabelText("提示词"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "开始测试" }));

    expect(onConfirm).toHaveBeenCalledWith({ model: null, prompt: null });
  });

  it("blocks control characters and overlong UTF-8 inputs before testing", () => {
    const onConfirm = vi.fn();
    render(<ProviderTestDialog provider={provider} onConfirm={onConfirm} onClose={vi.fn()} />);

    const model = screen.getByLabelText("模型");
    const prompt = screen.getByLabelText("提示词");
    fireEvent.change(model, { target: { value: "é".repeat(129) } });
    fireEvent.change(prompt, { target: { value: "prompt\twith a control" } });
    expect(model).toHaveAccessibleDescription("最多 256 字节");
    expect(prompt).toHaveAccessibleDescription("不能包含控制字符");
    expect(screen.getByRole("button", { name: "开始测试" })).toBeDisabled();
    fireEvent.change(prompt, { target: { value: "é".repeat(1001) } });
    expect(prompt).toHaveAccessibleDescription("最多 2000 字节");
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
