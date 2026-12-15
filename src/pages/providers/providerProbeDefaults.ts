import type { ProviderSummary } from "../../services/providers/providers";

export function getConfiguredProbeModel(
  provider: Pick<ProviderSummary, "availability_test_model" | "claude_models" | "model_mapping">
) {
  return (
    provider.availability_test_model?.trim() ||
    provider.model_mapping.default_model?.trim() ||
    provider.claude_models.main_model?.trim() ||
    provider.claude_models.sonnet_model?.trim() ||
    null
  );
}

export function validateProbeOverride(value: string, maxBytes: number) {
  if (/\p{Cc}/u.test(value)) return "不能包含控制字符";
  if (new TextEncoder().encode(value).length > maxBytes) return `最多 ${maxBytes} 字节`;
  return null;
}
