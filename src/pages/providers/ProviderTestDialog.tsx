import { useState } from "react";
import {
  normalizeProviderAvailabilityOverrides,
  type ProviderSummary,
} from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { getConfiguredProbeModel, validateProbeOverride } from "./providerProbeDefaults";

export function ProviderTestDialog({
  provider,
  onClose,
  onConfirm,
}: {
  provider: Pick<
    ProviderSummary,
    "name" | "availability_test_model" | "claude_models" | "model_mapping"
  >;
  onClose: () => void;
  onConfirm: (input: ReturnType<typeof normalizeProviderAvailabilityOverrides>) => void;
}) {
  const [model, setModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const modelError = validateProbeOverride(model, 256);
  const promptError = validateProbeOverride(prompt, 2000);
  const configuredModel = getConfiguredProbeModel(provider);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="测试供应商可用性"
      description={`将测试：${provider.name}`}
      className="max-w-lg"
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!modelError && !promptError) {
            onConfirm(normalizeProviderAvailabilityOverrides({ model, prompt }));
          }
        }}
      >
        <FormField
          label="模型"
          hint={
            modelError ??
            (configuredModel ? "已配置模型供参考，留空使用默认模型" : "留空使用默认模型")
          }
        >
          {(id, hintId) => (
            <Input
              id={id}
              aria-describedby={hintId}
              aria-invalid={Boolean(modelError)}
              value={model}
              onChange={(event) => setModel(event.currentTarget.value)}
              placeholder={configuredModel ?? "由后端选择"}
            />
          )}
        </FormField>
        <FormField label="提示词" hint={promptError ?? "留空使用默认提示词"}>
          {(id, hintId) => (
            <Input
              id={id}
              aria-describedby={hintId}
              aria-invalid={Boolean(promptError)}
              value={prompt}
              onChange={(event) => setPrompt(event.currentTarget.value)}
              placeholder="使用默认提示词"
            />
          )}
        </FormField>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={Boolean(modelError || promptError)}>
            开始测试
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
