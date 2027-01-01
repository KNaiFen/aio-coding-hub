import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/ui/shadcn/dialog";
import {
  useProviderModelCatalogQuery,
  useProviderModelsRefreshMutation,
} from "../../../query/providerModels";
import type { ProviderSummary } from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { ProviderModelCombobox } from "../ProviderModelCombobox";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../query/providerModels", () => ({
  useProviderModelCatalogQuery: vi.fn(),
  useProviderModelsRefreshMutation: vi.fn(),
}));
vi.mock("../../../services/providers/providers", () => ({
  providersList: vi.fn().mockResolvedValue([]),
}));

const CODEX_PROVIDER: ProviderSummary = {
  id: 11,
  provider_uuid: "11111111-1111-4111-8111-111111111111",
  cli_key: "codex",
  name: "Codex Test Provider",
  base_urls: ["https://example.test/v1"],
  base_url_mode: "order",
  claude_models: {},
  enabled: true,
  priority: 0,
  cost_multiplier: 1,
  limit_5h_usd: null,
  limit_daily_usd: null,
  daily_reset_mode: "fixed",
  daily_reset_time: "00:00:00",
  limit_weekly_usd: null,
  limit_monthly_usd: null,
  limit_total_usd: null,
  tags: [],
  note: "",
  created_at: 0,
  updated_at: 0,
  auth_mode: "api_key",
  oauth_provider_type: null,
  oauth_email: null,
  oauth_expires_at: null,
  oauth_last_error: null,
  source_provider_id: null,
  bridge_type: null,
  availability_test_model: "gpt-6.2-sol",
  availability_probe_enabled: false,
  availability_probe_interval_minutes: 10,
  custom_headers: [],
  proxy_mode: "follow_default",
  proxy_preset_uuid: null,
  upstream_http_protocol: "auto",
  upstream_request_compression: "none",
  api_key_configured: true,
  newapi_account_user_id: null,
  newapi_account_access_token_configured: false,
  model_mapping: { default_model: null, exact: {} },
  stream_idle_timeout_seconds: null,
  extension_values: [],
  upstream_retry_policy_override: null,
  model_routing_policy_override: null,
  oauth_min_remaining_percent: null,
  oauth_use_credits: false,
};

function ComboboxHarness({ inDialog }: { inDialog: boolean }) {
  const [value, setValue] = useState("");
  const combobox = (
    <ProviderModelCombobox
      ariaLabel="测试模型"
      provider={CODEX_PROVIDER}
      value={value}
      onChange={setValue}
      placeholder="选择模型"
    />
  );

  if (!inDialog) return combobox;

  return (
    <Dialog open={true} onOpenChange={() => {}}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>测试弹窗</DialogTitle>
        {combobox}
      </DialogContent>
    </Dialog>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useProviderModelCatalogQuery).mockReturnValue({
    data: {
      providerId: 11,
      providerUuid: CODEX_PROVIDER.provider_uuid,
      models: [
        {
          modelUuid: "m-1",
          remoteModelId: "gpt-6.2-sol",
          source: "remote",
          stale: false,
        },
        {
          modelUuid: "m-2",
          remoteModelId: "gpt-6.3-astra",
          source: "remote",
          stale: false,
        },
      ],
      lastErrorCode: null,
    },
    isLoading: false,
  } as unknown as ReturnType<typeof useProviderModelCatalogQuery>);
  vi.mocked(useProviderModelsRefreshMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof useProviderModelsRefreshMutation>);
});

describe("components/providers/ProviderModelCombobox", () => {
  it("portals the dropdown listbox inside DialogContent so modal scroll lock permits scrolling", () => {
    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <ComboboxHarness inDialog={true} />
      </QueryClientProvider>
    );

    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByRole("combobox", { name: "测试模型" });
    fireEvent.click(input);

    const listbox = within(dialog).getByRole("listbox", { name: "测试模型候选" });
    expect(dialog.contains(listbox)).toBe(true);
    expect(within(listbox).getByRole("option", { name: /gpt-6\.3-astra/ })).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("gpt-6.3-astra");
  });

  it("renders options normally outside a dialog", () => {
    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <ComboboxHarness inDialog={false} />
      </QueryClientProvider>
    );

    const input = screen.getByRole("combobox", { name: "测试模型" });
    fireEvent.click(input);

    const listbox = screen.getByRole("listbox", { name: "测试模型候选" });
    fireEvent.click(within(listbox).getByRole("option", { name: /gpt-6\.2-sol/ }));
    expect(input).toHaveValue("gpt-6.2-sol");
  });
});
