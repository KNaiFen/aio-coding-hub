import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqGlobalSettingsSetMutation,
  useIqTestCaseDeleteMutation,
  useIqTestCaseUpsertMutation,
  useIqTestCasesQuery,
} from "../../../query/iqTest";
import type { IqTestCase } from "../../../services/providers/iqTest";
import { providersList } from "../../../services/providers/providers";
import { createTestQueryClient } from "../../../test/utils/reactQuery";
import { IqTestSuiteDialog } from "../IqTestSuiteDialog";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("../../../query/iqTest", () => ({
  useIqTestCasesQuery: vi.fn(),
  useIqGlobalSettingsQuery: vi.fn(),
  useIqGlobalSettingsSetMutation: vi.fn(),
  useIqTestCaseUpsertMutation: vi.fn(),
  useIqTestCaseDeleteMutation: vi.fn(),
  useIqFingerprintBankStatusQuery: vi.fn(),
  useIqFingerprintBankSyncMutation: vi.fn(),
}));
vi.mock("../../../services/providers/providers", () => ({
  providersList: vi.fn(),
}));

const BUILTIN_CASE: IqTestCase = {
  caseUuid: "builtin-candy-logic",
  name: "糖果分配逻辑测试",
  description: "经典算术逻辑题",
  caseKind: "text",
  prompt: "有三袋糖果共 33 颗。",
  evalMode: "exact",
  evalConfigJson: JSON.stringify({
    expected: "9",
    extract_regex: "FINAL_ANSWER:\\s*(-?\\d+)",
    case_sensitive: true,
    trim: true,
    normalize_number: true,
  }),
  maxTokens: 1024,
  timeoutSecs: 60,
  temperature: 0,
  isBuiltin: true,
  enabled: true,
  sortOrder: 1,
  referenceArtifactHtml: null,
  referenceScore: null,
  captureFrameCount: 6,
  hasDefaultReference: false,
  createdAt: 1,
  updatedAt: 1,
};

const CUSTOM_CASE: IqTestCase = {
  caseUuid: "custom-1",
  name: "自定义关键词题",
  description: "检查关键输出",
  caseKind: "text",
  prompt: "输出 A=3 和 N=2",
  evalMode: "keyword_regex",
  evalConfigJson: JSON.stringify({
    must_include_all: ["A=3"],
    must_include_any: [],
    must_not_include: ["A=2"],
    match_regex: "(?is)^\\s*A=3",
    case_sensitive: false,
  }),
  maxTokens: 512,
  timeoutSecs: 60,
  temperature: null,
  isBuiltin: false,
  enabled: true,
  sortOrder: 2,
  referenceArtifactHtml: null,
  referenceScore: null,
  captureFrameCount: 6,
  hasDefaultReference: false,
  createdAt: 1,
  updatedAt: 1,
};

function renderDialog() {
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <IqTestSuiteDialog open={true} onOpenChange={vi.fn()} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(providersList).mockImplementation(async (cliKey) =>
    cliKey === "claude"
      ? ([
          {
            id: 1,
            provider_uuid: "judge-claude-1",
            cli_key: "claude",
            name: "官方 Claude",
            enabled: true,
          },
        ] as any)
      : []
  );
  vi.mocked(useIqGlobalSettingsQuery).mockReturnValue({
    data: {
      defaultJudgeProviderUuid: "judge-claude-1",
      defaultJudgeModel: "claude-sonnet-4",
      retentionDays: 7,
      maxArtifactsPerProvider: 30,
      fingerprintAutoSyncEnabled: false,
      fingerprintLastSyncCheckAt: 9,
      fingerprintConcurrency: 3,
      updatedAt: 10,
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useIqTestCasesQuery).mockReturnValue({
    data: [BUILTIN_CASE, CUSTOM_CASE],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useIqGlobalSettingsSetMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockImplementation(async (input) => ({
      ...input,
      fingerprintLastSyncCheckAt: 9,
      updatedAt: 11,
    })),
  } as any);
  vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockImplementation(async (input) => ({
      ...input,
      caseUuid: input.caseUuid ?? "created-uuid",
      isBuiltin: input.caseUuid === BUILTIN_CASE.caseUuid,
      createdAt: 1,
      updatedAt: 2,
    })),
  } as any);
  vi.mocked(useIqTestCaseDeleteMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(true),
  } as any);
  vi.mocked(useIqFingerprintBankStatusQuery).mockReturnValue({
    data: { ready: true, modelCount: 2, builtAt: "2026-04-12", sha256: "abcdef012345", models: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(useIqFingerprintBankSyncMutation).mockReturnValue({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue({
      ready: true,
      modelCount: 2,
      builtAt: "2026-04-12",
      sha256: "abcdef012345",
      models: [],
    }),
  } as any);
});

describe("pages/providers/IqTestSuiteDialog", () => {
  it("saves dirty global judge and retention settings", async () => {
    const mutateGlobal = vi.fn().mockResolvedValue({
      defaultJudgeProviderUuid: "judge-claude-1",
      defaultJudgeModel: "claude-opus-4",
      retentionDays: 14,
      maxArtifactsPerProvider: 50,
      fingerprintAutoSyncEnabled: false,
      fingerprintLastSyncCheckAt: 9,
      fingerprintConcurrency: 3,
      updatedAt: 12,
    });
    vi.mocked(useIqGlobalSettingsSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: mutateGlobal,
    } as any);

    renderDialog();

    const saveButton = screen.getByRole("button", { name: "保存全局设置" });
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("默认裁判模型"), {
      target: { value: "claude-opus-4" },
    });
    fireEvent.change(screen.getByLabelText("历史保留天数"), { target: { value: "14" } });
    fireEvent.change(screen.getByLabelText("每供应商画作保留上限"), { target: { value: "50" } });
    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(mutateGlobal).toHaveBeenCalledWith({
        defaultJudgeProviderUuid: "judge-claude-1",
        defaultJudgeModel: "claude-opus-4",
        retentionDays: 14,
        maxArtifactsPerProvider: 50,
        fingerprintAutoSyncEnabled: false,
        fingerprintConcurrency: 3,
      })
    );
  });

  it("keeps builtin preset core read-only and clones it into a custom case", async () => {
    const upsertMutate = vi.fn().mockImplementation(async (input) => ({
      ...input,
      caseUuid: "cloned-uuid",
      isBuiltin: false,
      createdAt: 1,
      updatedAt: 2,
    }));
    vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
      isPending: false,
      mutateAsync: upsertMutate,
    } as any);

    renderDialog();

    expect(screen.getByText("内置预设（核心题目只读）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "复制为自定义题" }));

    const nameInput = screen.getByLabelText("题目名称");
    expect(nameInput).toHaveValue("糖果分配逻辑测试（副本）");

    // Leave extract_regex blank -> must be omitted from JSON (not null)
    fireEvent.change(screen.getByLabelText("提取正则"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "保存题目" }));

    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    const payload = upsertMutate.mock.calls[0][0];
    expect(payload.caseUuid).toBeNull();
    expect(payload.evalMode).toBe("exact");
    const parsedConfig = JSON.parse(payload.evalConfigJson);
    expect(parsedConfig).toEqual({
      expected: "9",
      case_sensitive: true,
      trim: true,
      normalize_number: true,
      strict_unique_line: false,
    });
    expect("extract_regex" in parsedConfig).toBe(false);
  });

  it("allows max_tokens=0, serializes strict_unique_line, and renders builtin candy shape choice", async () => {
    const candyShapeCase: IqTestCase = {
      caseUuid: "builtin-candy-shape-choice",
      name: "可选形状的糖果（原题 · 答案 21）",
      description: "MIT magpie-model-lab 原版形状糖果题，要求所有最终答案行一致。",
      caseKind: "text",
      prompt: "袋子里有三种口味、两种形状的糖果。",
      evalMode: "exact",
      evalConfigJson: JSON.stringify({
        expected: "21",
        case_sensitive: true,
        trim: true,
        normalize_number: true,
        strict_unique_line: true,
      }),
      maxTokens: 16384,
      timeoutSecs: 180,
      temperature: 0,
      isBuiltin: true,
      enabled: true,
      sortOrder: 5,
      referenceArtifactHtml: null,
      referenceScore: null,
      captureFrameCount: 6,
      hasDefaultReference: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const upsertMutate = vi.fn().mockImplementation(async (input) => ({
      ...input,
      caseUuid: input.caseUuid ?? "custom-unlimited",
      isBuiltin: input.caseUuid === candyShapeCase.caseUuid,
      createdAt: 1,
      updatedAt: 2,
    }));
    vi.mocked(useIqTestCasesQuery).mockReturnValue({
      data: [BUILTIN_CASE, candyShapeCase],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useIqTestCasesQuery>);
    vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
      isPending: false,
      mutateAsync: upsertMutate,
    } as unknown as ReturnType<typeof useIqTestCaseUpsertMutation>);

    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: /可选形状的糖果（原题 · 答案 21）/ }));
    expect(screen.getByText("内置预设（核心题目只读）")).toBeInTheDocument();

    // Toggle builtin enabled status saves immediately without a separate save button
    fireEvent.click(screen.getByRole("switch", { name: "启用该内置题目" }));
    await waitFor(() =>
      expect(upsertMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          caseUuid: "builtin-candy-shape-choice",
          enabled: false,
        })
      )
    );

    // Clone builtin into custom, set maxTokens to 0 (unlimited), verify strict_unique_line preserved
    upsertMutate.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "复制为自定义题" }));
    const strictToggle = screen.getByRole("checkbox", {
      name: /严格多行数值一致性（strict_unique_line）/,
    });
    expect(strictToggle).toBeChecked();

    fireEvent.change(screen.getByLabelText("输出上限"), { target: { value: "63" } });
    expect(screen.getByText("输出上限必须为 0（不限）或 64–65536")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存题目" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("输出上限"), { target: { value: "0" } });
    expect(screen.queryByText("输出上限必须为 0（不限）或 64–65536")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存题目" }));

    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate.mock.calls[0][0].maxTokens).toBe(0);
    expect(JSON.parse(upsertMutate.mock.calls[0][0].evalConfigJson)).toEqual({
      expected: "21",
      case_sensitive: true,
      trim: true,
      normalize_number: true,
      strict_unique_line: true,
    });
  });

  it("preserves Rust inline regex flags and deletes custom case after confirmation", async () => {
    const upsertMutate = vi.fn().mockImplementation(async (input) => ({
      ...input,
      isBuiltin: false,
      createdAt: 1,
      updatedAt: 2,
    }));
    const deleteMutate = vi.fn().mockResolvedValue(true);
    vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
      isPending: false,
      mutateAsync: upsertMutate,
    } as any);
    vi.mocked(useIqTestCaseDeleteMutation).mockReturnValue({
      isPending: false,
      mutateAsync: deleteMutate,
    } as any);

    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: /自定义关键词题/ }));
    expect(screen.getByLabelText("匹配正则")).toHaveValue("(?is)^\\s*A=3");
    expect(screen.getByRole("button", { name: "保存题目" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "保存题目" }));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(JSON.parse(upsertMutate.mock.calls[0][0].evalConfigJson)).toEqual({
      must_include_all: ["A=3"],
      must_include_any: [],
      must_not_include: ["A=2"],
      match_regex: "(?is)^\\s*A=3",
      case_sensitive: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "删除题目" }));
    const confirmDialog = within(screen.getByRole("dialog", { name: "确认删除题目" }));
    fireEvent.click(confirmDialog.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(deleteMutate).toHaveBeenCalledWith("custom-1"));
  });

  it("pairs fingerprint caseKind with fingerprint evalMode and saves auto-sync toggle", async () => {
    const mutateGlobal = vi.fn().mockResolvedValue({
      defaultJudgeProviderUuid: "judge-claude-1",
      defaultJudgeModel: "claude-sonnet-4",
      retentionDays: 7,
      maxArtifactsPerProvider: 30,
      fingerprintAutoSyncEnabled: true,
      fingerprintLastSyncCheckAt: 9,
      fingerprintConcurrency: 3,
      updatedAt: 20,
    });
    const upsertMutate = vi.fn().mockImplementation(async (input) => ({
      ...input,
      caseUuid: "custom-fp-uuid",
      isBuiltin: false,
      createdAt: 1,
      updatedAt: 2,
    }));
    vi.mocked(useIqGlobalSettingsSetMutation).mockReturnValue({
      isPending: false,
      mutateAsync: mutateGlobal,
    } as unknown as ReturnType<typeof useIqGlobalSettingsSetMutation>);
    vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
      isPending: false,
      mutateAsync: upsertMutate,
    } as unknown as ReturnType<typeof useIqTestCaseUpsertMutation>);

    renderDialog();

    fireEvent.click(screen.getByRole("switch", { name: "指纹参考库自动更新" }));
    fireEvent.click(screen.getByRole("button", { name: "保存全局设置" }));
    await waitFor(() =>
      expect(mutateGlobal).toHaveBeenCalledWith({
        defaultJudgeProviderUuid: "judge-claude-1",
        defaultJudgeModel: "claude-sonnet-4",
        retentionDays: 7,
        maxArtifactsPerProvider: 30,
        fingerprintAutoSyncEnabled: true,
        fingerprintConcurrency: 3,
      })
    );

    fireEvent.click(screen.getByRole("button", { name: "新建题目" }));
    const caseKindSelect = screen.getByLabelText("题型");
    const evalModeSelect = screen.getByLabelText("校验方式");

    // Non-fingerprint caseKind must not allow fingerprint evalMode
    expect(within(evalModeSelect).queryByRole("option", { name: "模型指纹" })).toBeNull();

    // Selecting fingerprint caseKind locks evalMode to fingerprint
    fireEvent.change(caseKindSelect, { target: { value: "fingerprint" } });
    expect(evalModeSelect).toHaveValue("fingerprint");
    expect(evalModeSelect).toBeDisabled();

    fireEvent.change(screen.getByLabelText("题目名称"), { target: { value: "自定义指纹题" } });
    fireEvent.change(screen.getByLabelText("题目 Prompt"), { target: { value: "输出随机数列" } });
    fireEvent.click(screen.getByRole("button", { name: "保存题目" }));

    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate.mock.calls[0][0]).toMatchObject({
      caseKind: "fingerprint",
      evalMode: "fingerprint",
      evalConfigJson: "{}",
    });

    // Switching back to text unpairs evalMode away from fingerprint
    fireEvent.click(screen.getByRole("button", { name: "新建题目" }));
    fireEvent.change(screen.getByLabelText("题型"), { target: { value: "fingerprint" } });
    fireEvent.change(screen.getByLabelText("题型"), { target: { value: "text" } });
    expect(screen.getByLabelText("校验方式")).toHaveValue("exact");
    expect(screen.getByLabelText("校验方式")).toBeEnabled();
  });

  it("exposes shared test concurrency label and saves builtin visual high and low reference anchors", async () => {
    const visualBuiltin: IqTestCase = {
      ...BUILTIN_CASE,
      caseUuid: "builtin-pelican-bicycle",
      name: "鹈鹕骑自行车",
      caseKind: "visual_html",
      evalMode: "llm_judge",
      evalConfigJson: "{}",
      referenceArtifactHtml: "<svg>high</svg>",
      referenceScore: 95,
      lowReferenceArtifactHtml: "<svg>low</svg>",
      lowReferenceScore: 30,
      hasDefaultReference: true,
    };
    const upsertMutate = vi.fn().mockImplementation(async (input) => ({
      ...visualBuiltin,
      ...input,
      updatedAt: 99,
    }));
    vi.mocked(useIqTestCasesQuery).mockReturnValue({
      data: [visualBuiltin],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(useIqTestCaseUpsertMutation).mockReturnValue({
      isPending: false,
      mutateAsync: upsertMutate,
    } as any);

    renderDialog();

    expect(screen.getByLabelText("测试并发数")).toHaveValue("3");
    expect(screen.getByLabelText("参考标杆分")).toHaveValue(95);
    expect(screen.getByLabelText("低分反例标杆分")).toHaveValue(30);
    expect(screen.getByLabelText("低分反例源码")).toHaveValue("<svg>low</svg>");

    fireEvent.change(screen.getByLabelText("低分反例标杆分"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("低分反例源码"), {
      target: { value: "<svg>broken-wheel</svg>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存参考设置" }));

    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(1));
    expect(upsertMutate.mock.calls[0][0]).toMatchObject({
      caseUuid: "builtin-pelican-bicycle",
      referenceArtifactHtml: "<svg>high</svg>",
      referenceScore: 95,
      lowReferenceArtifactHtml: "<svg>broken-wheel</svg>",
      lowReferenceScore: 25,
      resetReferenceToDefault: false,
      resetLowReferenceToDefault: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "恢复默认低分反例（30分）" }));
    await waitFor(() => expect(upsertMutate).toHaveBeenCalledTimes(2));
    expect(upsertMutate.mock.calls[1][0]).toMatchObject({
      caseUuid: "builtin-pelican-bicycle",
      resetReferenceToDefault: false,
      resetLowReferenceToDefault: true,
    });
  });
});
