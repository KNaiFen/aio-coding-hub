import type {
  IqBucketState,
  IqCaseKind,
  IqClientSimulationMode,
  IqEvalMode,
  IqJudgeMode,
  IqSuiteMode,
  ProviderIqFingerprintDecision,
} from "../generated/bindings";

export const IQ_TEST_CAPTURE_REQUEST_EVENT = "iq_test:capture_request";
export const IQ_TEST_UPDATED_EVENT = "iq_test:updated";
export const IQ_TEST_PROGRESS_EVENT_NAME = "iq_test:progress";
export const IQ_TEST_BUILTIN_FINGERPRINT_CASE_UUID = "builtin-model-fingerprint";

// Mirrors domain/iq_test/store.rs.
export const IQ_TEST_LIMITS = {
  normalIntervalMinutes: { min: 5, max: 1440 },
  abnormalIntervalMinutes: { min: 1, max: 1440 },
  timeoutSecs: { min: 15, max: 300 },
  maxTokens: { min: 64, max: 65536 },
  maxTokensUnlimited: 0,
  retentionDays: { min: 1, max: 90 },
  maxArtifactsPerProvider: { min: 5, max: 200 },
  quarantineConsecutiveFailures: { min: 1, max: 5 },
  quarantineMaxDurationMinutes: { min: 0, max: 10080 },
  dailyMaxRuns: { min: 0, max: 288 },
  fingerprintConcurrency: { min: 1, max: 3 },
  captureFrameCounts: [4, 6, 8] as const,
  referenceScore: { min: 0, max: 100 },
  quietHours: { format: "HH:MM" },
  reasoningEfforts: ["none", "low", "medium", "high", "xhigh"],
  clientSimulationModes: ["standard", "match_cli"],
} as const;

export const IQ_CLIENT_SIMULATION_MODE_LABELS = {
  standard: "标准 API",
  match_cli: "模拟 CLI",
} satisfies Record<IqClientSimulationMode, string>;

export const IQ_REASONING_EFFORT_LABELS = {
  none: "关闭",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
} satisfies Record<(typeof IQ_TEST_LIMITS.reasoningEfforts)[number], string>;

export const IQ_FINGERPRINT_DECISION_LABELS = {
  scored: "已评分",
  partial: "部分采样有效",
  unscorable: "有效采样不足",
  not_model: "数列特征不符",
  error: "检测失败",
} satisfies Record<ProviderIqFingerprintDecision, string>;

export const IQ_VERDICT_LABELS = {
  pass: "健康",
  degraded: "疑似降智",
  fail: "确认降智",
  truncated: "输出截断（不计降智）",
  review: "待复核",
  judge_error: "裁判异常",
  transport_error: "传输异常",
  no_data: "无数据",
} satisfies Record<IqBucketState, string>;

export const IQ_JUDGE_MODE_LABELS = {
  visual: "视觉评判",
  source: "代码评判",
  source_fallback: "降级为代码评判",
  none: "未使用裁判",
} satisfies Record<IqJudgeMode, string>;

export const IQ_SUITE_MODE_LABELS = {
  all: "串行全跑",
  round_robin: "轮询抽一题",
} satisfies Record<IqSuiteMode, string>;

export const IQ_EVAL_MODE_LABELS = {
  exact: "精确匹配",
  keyword_regex: "关键词或正则",
  llm_judge: "模型裁判",
  hybrid: "混合评判",
  fingerprint: "模型指纹",
} satisfies Record<IqEvalMode, string>;

export const IQ_CASE_KIND_LABELS = {
  text: "文本",
  visual_html: "视觉 HTML",
  fingerprint: "模型指纹",
} satisfies Record<IqCaseKind, string>;
