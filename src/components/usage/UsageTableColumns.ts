// Usage: 用量表格列定义 — UsageLeaderboardTable 与 UsageTableSkeleton 共享。

export const TABLE_COLUMNS = [
  { key: "rank", label: "#", width: "w-5", align: "left" },
  { key: "name", label: "名称", width: "w-32", align: "left" },
  { key: "requests", label: "请求数", width: "w-14", align: "right" },
  { key: "successRate", label: "成功率", width: "w-12", align: "right" },
  { key: "tokens", label: "总 Token", width: "w-16", align: "right" },
  { key: "cache", label: "缓存 / 命中率", width: "w-20", align: "right" },
  { key: "costUsd", label: "花费金额", width: "w-14", align: "right" },
  { key: "costPercent", label: "费用占比", width: "w-24", align: "right" },
  { key: "costPer1k", label: "$/1K Token", width: "w-16", align: "right" },
  { key: "avgDuration", label: "平均耗时", width: "w-14", align: "right" },
  { key: "avgTtfb", label: "平均首字", width: "w-14", align: "right" },
  { key: "avgSpeed", label: "平均速率", width: "w-16", align: "right" },
] as const;
