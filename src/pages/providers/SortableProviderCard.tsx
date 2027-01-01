import {
  cloneElement,
  isValidElement,
  memo,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Copy,
  GripVertical,
  Library,
  Pencil,
  RefreshCw,
  Share2,
  Trash2,
  Zap,
} from "lucide-react";
import { FREE_TAG } from "../../constants/providers";
import type { GatewayProviderCircuitStatus } from "../../services/gateway/gateway";
import type { ProxyPresetView } from "../../services/gateway/proxyPresets";
import type {
  ProviderAvailabilityTimeline,
  ProviderIqTimeline,
} from "../../generated/bindings";
import { IQ_VERDICT_LABELS } from "../../constants/iqTest";
import { getGatewayCircuitDerivedState } from "../../query/gateway";
import {
  refreshProviderOAuthLimits,
  resetProviderOAuthCodexQuota,
  useOAuthLimitsQuery,
} from "../../query/providers";
import {
  getProviderTypeInfo,
  type ClaudeModels,
  type ProviderSummary,
} from "../../services/providers/providers";
import { OAuthQuotaUsageInline } from "../../components/providers/OAuthQuotaUsageInline";
import { ProviderAccountUsageInline } from "../../components/providers/ProviderAccountUsageInline";
import { ProviderAvailabilityStrip } from "../../components/providers/ProviderAvailabilityStrip";
import { openDesktopUrl } from "../../services/desktop/opener";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { useNowUnix } from "../../hooks/useNowUnix";
import { cn } from "../../utils/cn";
import { formatCountdownSeconds, formatUnixSeconds, formatUsdRaw } from "../../utils/formatters";
import { providerBaseUrlSummary } from "./baseUrl";

const NOTE_URL_RE = /https?:\/\/[^\s]+/g;

function getConfiguredClaudeModelMappings(claudeModels: ClaudeModels | null | undefined) {
  const fields: Array<[label: string, value: string | null | undefined]> = [
    ["主模型", claudeModels?.main_model],
    ["推理模型(Thinking)", claudeModels?.reasoning_model],
    ["Haiku 默认模型", claudeModels?.haiku_model],
    ["Sonnet 默认模型", claudeModels?.sonnet_model],
    ["Opus 默认模型", claudeModels?.opus_model],
  ];

  return fields.flatMap(([label, value]) => {
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed ? [`${label}: ${trimmed}`] : [];
  });
}

function trimTrailingUrlPunctuation(url: string) {
  return url.replace(/[.,!?;:，。；：]+$/u, "");
}

async function openProviderNoteUrl(url: string) {
  try {
    await openDesktopUrl(url);
  } catch {
    try {
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {}
  }
}

function handleProviderNoteUrlClick(event: ReactMouseEvent<HTMLAnchorElement>, url: string) {
  event.preventDefault();
  event.stopPropagation();
  void openProviderNoteUrl(url);
}

function providerTagClassName(tag: string) {
  if (tag === FREE_TAG) {
    return "shrink-0 rounded-[3px] bg-emerald-100/80 px-1.5 py-[1px] font-mono text-[10.5px] font-medium leading-4 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300";
  }
  return "shrink-0 font-mono text-[11px] font-normal leading-4 text-muted-foreground";
}

function ProviderNote({ note }: { note: string }) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;

  for (const match of note.matchAll(NOTE_URL_RE)) {
    const rawUrl = match[0];
    const start = match.index ?? 0;
    const normalizedUrl = trimTrailingUrlPunctuation(rawUrl);
    const trailingText = rawUrl.slice(normalizedUrl.length);

    if (start > lastIndex) {
      nodes.push(note.slice(lastIndex, start));
    }

    nodes.push(
      <a
        key={`${normalizedUrl}-${start}`}
        href={normalizedUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => handleProviderNoteUrlClick(event, normalizedUrl)}
        className="text-sky-600 underline underline-offset-2 transition hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300"
      >
        {normalizedUrl}
      </a>
    );

    if (trailingText) {
      nodes.push(trailingText);
    }

    lastIndex = start + rawUrl.length;
  }

  if (lastIndex < note.length) {
    nodes.push(note.slice(lastIndex));
  }

  return <>{nodes.length > 0 ? nodes : note}</>;
}

function EdgeAction({ children }: { children: ReactNode }) {
  if (!isValidElement(children)) return <>{children}</>;

  const element = children as ReactElement<{ className?: string }>;
  return cloneElement(element, {
    className: cn(element.props.className, "w-full justify-center"),
  });
}

export type SortableProviderCardProps = {
  provider: ProviderSummary;
  availability?: ProviderAvailabilityTimeline | null;
  iqTimeline?: ProviderIqTimeline | null;
  iqQuarantineClearing?: boolean;
  onClearIqQuarantine?: (provider: ProviderSummary) => void;
  onSelectIqRun?: (provider: ProviderSummary, runId: number, hasVisualArtifact: boolean) => void;
  sourceProviderName?: string | null;
  sourceProvider?: ProviderSummary | null;
  proxyPreset?: ProxyPresetView | null;
  trailing?: ReactNode;
  children?: ReactNode;
  circuit: GatewayProviderCircuitStatus | null;
  circuitResetting: boolean;
  onResetCircuit: (provider: ProviderSummary) => void;
  onTestAvailability?: (provider: ProviderSummary) => void;
  testAvailabilityLoading?: boolean;
  onManageModels?: (provider: ProviderSummary) => void;
  onDuplicate?: (provider: ProviderSummary) => void;
  duplicateLoading?: boolean;
  onShare?: (provider: ProviderSummary) => void;
  shareLoading?: boolean;
  onToggleEnabled?: (provider: ProviderSummary) => void;
  onEdit: (provider: ProviderSummary) => void;
  onDelete: (provider: ProviderSummary) => void;
};

type ProviderCardProps = SortableProviderCardProps & {
  className?: string;
  dragHandleProps?: ButtonHTMLAttributes<HTMLButtonElement>;
} & HTMLAttributes<HTMLDivElement>;

const ProviderCard = memo(function ProviderCard({
  provider,
  availability = null,
  iqTimeline = null,
  iqQuarantineClearing = false,
  onClearIqQuarantine,
  onSelectIqRun,
  sourceProviderName = null,
  sourceProvider = null,
  proxyPreset = null,
  trailing = null,
  children = null,
  circuit,
  circuitResetting,
  onResetCircuit,
  onTestAvailability,
  testAvailabilityLoading = false,
  onManageModels,
  onDuplicate,
  duplicateLoading = false,
  onShare,
  shareLoading = false,
  onToggleEnabled,
  onEdit,
  onDelete,
  className,
  dragHandleProps,
  ...cardProps
}: ProviderCardProps) {
  const trailingContent = trailing ?? children;
  const claudeModelMappings = getConfiguredClaudeModelMappings(provider.claude_models);
  const claudeModelsCount = claudeModelMappings.length;
  const hasClaudeModels = claudeModelsCount > 0;

  const limitChips = [
    provider.limit_5h_usd != null ? `5h ≤ ${formatUsdRaw(provider.limit_5h_usd)}` : null,
    provider.limit_daily_usd != null
      ? `日 ≤ ${formatUsdRaw(provider.limit_daily_usd)}（${
          provider.daily_reset_mode === "fixed" ? `固定 ${provider.daily_reset_time}` : "滚动 24h"
        }）`
      : null,
    provider.limit_weekly_usd != null ? `周 ≤ ${formatUsdRaw(provider.limit_weekly_usd)}` : null,
    provider.limit_monthly_usd != null ? `月 ≤ ${formatUsdRaw(provider.limit_monthly_usd)}` : null,
    provider.limit_total_usd != null
      ? `总 ≤ ${formatUsdRaw(provider.limit_total_usd)}（无重置）`
      : null,
  ].filter((v): v is string => Boolean(v));
  const hasLimits = limitChips.length > 0;

  const circuitState = useMemo(() => getGatewayCircuitDerivedState(circuit), [circuit]);
  const { displayState, isUnavailable, unavailableUntil } = circuitState;
  const iqQuarantined = iqTimeline?.isQuarantined === true;
  const iqQuarantineTitle = useMemo(() => {
    if (!iqQuarantined || !iqTimeline) return "";
    const parts: string[] = [];
    for (let index = iqTimeline.buckets.length - 1; index >= 0; index -= 1) {
      const bucket = iqTimeline.buckets[index];
      if (
        !bucket.isCarryForward &&
        (bucket.effectiveVerdict === "fail" || bucket.effectiveVerdict === "degraded")
      ) {
        parts.push(`触发结论：${IQ_VERDICT_LABELS[bucket.effectiveVerdict]}`);
        if (bucket.latestSummary) {
          parts.push(`摘要：${bucket.latestSummary}`);
        }
        break;
      }
    }
    parts.push(
      iqTimeline.quarantineExpiresAtUnix != null
        ? `到期时间：${formatUnixSeconds(iqTimeline.quarantineExpiresAtUnix)}`
        : "到期时间：持续至下次智商恢复"
    );
    parts.push(`异常复测间隔：${iqTimeline.activeIntervalMinutes} 分钟`);
    return parts.join("\n");
  }, [iqQuarantined, iqTimeline]);
  const handleSelectIqRun = useCallback(
    (runId: number, hasVisualArtifact: boolean) => {
      onSelectIqRun?.(provider, runId, hasVisualArtifact);
    },
    [onSelectIqRun, provider]
  );
  const { isBridge, isCx2ccGateway } = getProviderTypeInfo(provider);
  const isOAuth =
    provider.auth_mode === "oauth" && !isBridge && provider.source_provider_id == null;
  const oauthPolicyBadgeClass =
    "shrink-0 font-mono text-[11px] font-normal tabular-nums leading-4 text-muted-foreground";
  const [apiKeyDetailsVisible, setApiKeyDetailsVisible] = useState(false);
  const [limitsRefreshing, setLimitsRefreshing] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [resettingCodexQuota, setResettingCodexQuota] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { data: oauthLimits = null, isLoading: limitsQueryLoading } = useOAuthLimitsQuery(
    provider.id,
    isOAuth
  );
  const limitsLoading = limitsQueryLoading || limitsRefreshing;
  const shouldTrackNowUnix =
    isUnavailable ||
    (isOAuth &&
      oauthLimits != null &&
      (oauthLimits.limit_5h_reset_at != null || oauthLimits.limit_weekly_reset_at != null));
  const nowUnix = useNowUnix(shouldTrackNowUnix);
  const unavailableRemaining =
    unavailableUntil != null ? Math.max(0, unavailableUntil - nowUnix) : null;
  const unavailableCountdown =
    unavailableRemaining != null ? formatCountdownSeconds(unavailableRemaining) : null;
  // 四态徽章：open 红“熔断”、cooldown 中性“冷却中”（正名，不再误称熔断）、
  // half_open 琥珀“试探恢复中”（无倒计时）、healthy 不渲染。
  const circuitBadge =
    displayState === "open"
      ? {
          label: `熔断${unavailableCountdown ? ` ${unavailableCountdown}` : ""}`,
          title:
            unavailableUntil != null ? `熔断至 ${formatUnixSeconds(unavailableUntil)}` : "熔断",
          dotClass: "bg-rose-500",
          className: "text-rose-600 dark:text-rose-400",
        }
      : displayState === "cooldown"
        ? {
            label: `冷却中${unavailableCountdown ? ` ${unavailableCountdown}` : ""}`,
            title:
              unavailableUntil != null ? `冷却至 ${formatUnixSeconds(unavailableUntil)}` : "冷却中",
            dotClass: "bg-muted-foreground",
            className: "text-muted-foreground",
          }
        : displayState === "half_open"
          ? {
              label: "试探恢复中",
              title: "试探恢复中（半开试探，成功后自动恢复）",
              dotClass: "bg-amber-500",
              className: "text-amber-700 dark:text-amber-300",
            }
          : null;
  const bridgeSourceName =
    sourceProviderName ??
    sourceProvider?.name ??
    (provider.source_provider_id != null
      ? `#${provider.source_provider_id}`
      : "当前 AIO 服务 Codex 网关");
  const bridgeRouteLabel = isCx2ccGateway
    ? "跟随当前 Codex 分流"
    : (sourceProvider?.base_urls[0] ?? "跟随网关默认路由");
  const bridgeBadgeLabel =
    provider.bridge_type === "codex_to_openai_chat"
      ? "Chat"
      : provider.bridge_type === "codex_to_openai_responses"
        ? "Responses"
        : provider.bridge_type === "codex_to_anthropic_messages"
          ? "Messages"
          : "CX2CC";
  const bridgeTitle =
    provider.bridge_type === "codex_to_openai_chat"
      ? "Codex → Chat Completions"
      : provider.bridge_type === "codex_to_openai_responses"
        ? "Codex → Responses"
        : provider.bridge_type === "codex_to_anthropic_messages"
          ? "Codex → Anthropic Messages"
          : "CX2CC 转译模式";
  const visibleTags = provider.tags ?? [];
  const resetCreditCount =
    isOAuth && provider.cli_key === "codex"
      ? (oauthLimits?.reset_credit_available_count ?? null)
      : null;
  const showResetCredit = resetCreditCount != null;
  const canResetCredit = Boolean(
    showResetCredit && resetCreditCount > 0 && !limitsLoading && !resettingCodexQuota
  );

  async function handleConfirmCodexReset() {
    if (!canResetCredit) return;
    setResettingCodexQuota(true);
    setResetError(null);
    try {
      const result = await resetProviderOAuthCodexQuota(queryClient, provider.id, {
        resetCircuitAfterRefresh: true,
      });
      if (result.refresh_error) {
        setResetError(`已重置，但刷新用量失败：${result.refresh_error}`);
      }
    } catch (error) {
      setResetError(`重置失败：${String(error)}`);
    } finally {
      setResettingCodexQuota(false);
      setResetConfirmOpen(false);
    }
  }

  return (
    <>
      <div
        className={cn(
          "group flex flex-col gap-2 bg-background px-5 py-2.5 transition-colors duration-100 hover:bg-state-hover/50 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between",
          displayState === "open" && "border-l-2 border-l-rose-500 pl-2",
          displayState === "half_open" && "border-l-2 border-l-amber-500 pl-2",
          iqQuarantined &&
            displayState !== "open" &&
            displayState !== "half_open" &&
            "border-l-2 border-l-purple-500 pl-2",
          !provider.enabled && displayState === "healthy" && !iqQuarantined && "opacity-75 hover:opacity-100",
          className
        )}
        {...cardProps}
      >
        <div className="flex min-w-0 items-start gap-2 sm:flex-1">
          {dragHandleProps ? (
            <button
              type="button"
              className="mt-0.5 inline-flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/45 transition-colors hover:bg-state-hover hover:text-foreground group-hover:text-muted-foreground active:cursor-grabbing"
              title="拖拽排序"
              aria-label={`拖拽调整 ${provider.name} 顺序`}
              {...dragHandleProps}
            >
              <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <span
                aria-hidden="true"
                className={cn(
                  "h-[5px] w-[5px] shrink-0 rounded-full",
                  displayState === "open"
                    ? "bg-rose-500"
                    : displayState === "half_open"
                      ? "bg-amber-500"
                      : displayState === "cooldown"
                        ? "bg-muted-foreground"
                        : iqQuarantined
                          ? "bg-purple-500"
                          : provider.enabled
                            ? "bg-emerald-500"
                            : "bg-line-strong"
                )}
              />
              <div className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                {provider.name}
              </div>
              {circuitBadge ? (
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center font-mono text-[11px] font-medium tabular-nums leading-4",
                    circuitBadge.className
                  )}
                  title={circuitBadge.title}
                >
                  {circuitBadge.label}
                </span>
              ) : null}
              {iqQuarantined ? (
                <span
                  className="inline-flex shrink-0 items-center whitespace-nowrap rounded-[3px] bg-purple-500/10 px-1.5 py-[1px] font-mono text-[10.5px] font-medium leading-4 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300"
                  title={iqQuarantineTitle}
                >
                  智商熔断
                </span>
              ) : null}
              <span aria-hidden="true" className="text-[11px] text-line-strong">
                ·
              </span>
              {isOAuth ? (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (limitsRefreshing) return;
                      setLimitsRefreshing(true);
                      void refreshProviderOAuthLimits(queryClient, provider.id, {
                        resetCircuitAfterRefresh: true,
                      })
                        .catch(() => {})
                        .finally(() => setLimitsRefreshing(false));
                    }}
                    disabled={limitsRefreshing}
                    className={cn(
                      "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-0.5 font-mono text-[11px] font-medium leading-4 transition-colors hover:underline",
                      provider.oauth_last_error
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-emerald-700 dark:text-emerald-400"
                    )}
                    title={
                      provider.oauth_last_error
                        ? `OAuth 错误: ${provider.oauth_last_error}（点击刷新用量）`
                        : provider.oauth_email
                          ? `OAuth: ${provider.oauth_email}（点击刷新用量）`
                          : "OAuth 已连接（点击刷新用量）"
                    }
                  >
                    <RefreshCw className={cn("h-2.5 w-2.5", limitsLoading && "animate-spin")} />
                    OAuth
                  </button>
                  {provider.oauth_min_remaining_percent != null ? (
                    <span className={oauthPolicyBadgeClass}>
                      阈值 &lt;{provider.oauth_min_remaining_percent}%
                    </span>
                  ) : null}
                  {provider.cli_key === "codex" && provider.oauth_use_credits ? (
                    <span
                      className={oauthPolicyBadgeClass}
                      title="套餐耗尽且存在可用 Credits 时允许继续路由"
                    >
                      Credits
                    </span>
                  ) : null}
                </>
              ) : isBridge ? (
                <span
                  className="inline-flex shrink-0 items-center font-mono text-[11px] font-medium leading-4 text-secondary-foreground"
                  title={bridgeTitle}
                >
                  {bridgeBadgeLabel}
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setApiKeyDetailsVisible((current) => !current);
                    }}
                    className="inline-flex shrink-0 cursor-pointer items-center border-b border-dotted border-line-strong font-mono text-[11px] font-medium leading-4 text-secondary-foreground transition-colors hover:text-foreground"
                    title="API Key 认证"
                  >
                    API Key
                  </button>
                  <span className="shrink-0 font-mono text-[11px] font-normal leading-4 text-muted-foreground">
                    {provider.base_url_mode === "ping" ? "Ping" : "顺序"}
                  </span>
                </>
              )}
              {isBridge && provider.cost_multiplier !== 0 && (
                <span
                  className="shrink-0 font-mono text-[11px] font-medium tabular-nums leading-4 text-secondary-foreground"
                  title={`价格倍率: x${provider.cost_multiplier.toFixed(2)}`}
                >
                  x{provider.cost_multiplier.toFixed(2)}
                </span>
              )}
              {provider.cli_key === "claude" && hasClaudeModels ? (
                <span
                  className="shrink-0 font-mono text-[11px] tabular-nums leading-4 text-muted-foreground"
                  title={[
                    `已配置 Claude 模型映射（${claudeModelsCount}/5）`,
                    ...claudeModelMappings,
                  ].join("\n")}
                >
                  模型映射 {claudeModelsCount}/5
                </span>
              ) : null}
              {hasLimits ? (
                <span
                  className="shrink-0 font-mono text-[11px] leading-4 text-muted-foreground"
                  title={limitChips.join("\n")}
                >
                  限额
                </span>
              ) : null}
              {!isBridge && provider.proxy_mode === "direct" ? (
                <span
                  className="shrink-0 font-mono text-[11px] leading-4 text-muted-foreground"
                  title="强制直连（绕过默认上游代理）"
                >
                  代理: 直连
                </span>
              ) : !isBridge && provider.proxy_mode === "preset" ? (
                <span
                  className={cn(
                    "shrink-0 font-mono text-[11px] leading-4",
                    proxyPreset?.blockedSelfLoop
                      ? "font-medium text-rose-600 dark:text-rose-400"
                      : "text-muted-foreground"
                  )}
                  title={
                    proxyPreset?.blockedSelfLoop
                      ? `代理预设已被自循环保护拦截：${proxyPreset.blockedSelfLoop}`
                      : proxyPreset
                        ? `使用代理预设: ${proxyPreset.name} (${proxyPreset.proxyUrl})`
                        : `使用代理预设: ${provider.proxy_preset_uuid ?? ""}`
                  }
                >
                  代理: {proxyPreset?.name ?? "已绑定预设"}
                </span>
              ) : null}
              {!isBridge && provider.upstream_http_protocol === "http1_only" ? (
                <span
                  className="shrink-0 font-mono text-[11px] leading-4 text-muted-foreground"
                  title="强制 HTTP/1.1 上传（禁用 HTTP/2）"
                >
                  HTTP/1.1
                </span>
              ) : null}
              {!isBridge &&
              provider.upstream_request_compression &&
              provider.upstream_request_compression !== "none" ? (
                <span
                  className="shrink-0 font-mono text-[11px] leading-4 text-muted-foreground"
                  title={`上游请求体启用 ${provider.upstream_request_compression.toUpperCase()} 压缩`}
                >
                  压缩: {provider.upstream_request_compression}
                </span>
              ) : null}
              {visibleTags.map((tag) => (
                <span key={tag} className={providerTagClassName(tag)} title={`标签: ${tag}`}>
                  {tag}
                </span>
              ))}
            </div>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-[13px]">
              {isOAuth ? (
                <>
                  {provider.oauth_email ? (
                    <span
                      className="cursor-default truncate font-mono text-[11.5px] text-muted-foreground"
                      title={`OAuth: ${provider.oauth_email}`}
                    >
                      {provider.oauth_email}
                    </span>
                  ) : null}
                  <OAuthQuotaUsageInline
                    cliKey={provider.cli_key}
                    limits={oauthLimits}
                    nowUnix={nowUnix}
                    oauthUseCredits={provider.oauth_use_credits}
                    className="contents"
                    segmentClassName="cursor-default text-[11.5px]"
                    resetCreditDisabled={!canResetCredit}
                    resetCreditLoading={resettingCodexQuota}
                    onResetCreditClick={
                      showResetCredit
                        ? () => {
                            if (!canResetCredit) return;
                            setResetConfirmOpen(true);
                          }
                        : undefined
                    }
                  />
                  {resetError ? (
                    <span className="shrink-0 text-[11.5px] text-rose-600 dark:text-rose-400">
                      {resetError}
                    </span>
                  ) : null}
                </>
              ) : isBridge ? (
                <>
                  <span
                    className="cursor-default truncate font-mono text-[11.5px] text-secondary-foreground"
                    title={`来源: ${bridgeSourceName}`}
                  >
                    来源: {bridgeSourceName}
                  </span>
                  <span
                    className="cursor-default truncate font-mono text-[11.5px] text-muted-foreground"
                    title={bridgeRouteLabel}
                  >
                    {bridgeRouteLabel}
                  </span>
                </>
              ) : (
                <>
                  {apiKeyDetailsVisible ? (
                    <span
                      className="cursor-default truncate font-mono text-[11.5px] text-muted-foreground"
                      title={provider.base_urls.join("\n")}
                    >
                      {providerBaseUrlSummary(provider)}
                    </span>
                  ) : null}
                  <ProviderAccountUsageInline
                    provider={provider}
                    className="contents"
                    segmentClassName="cursor-pointer text-[11.5px]"
                  />
                </>
              )}
            </div>
            {provider.note ? (
              <div
                className="mt-1 cursor-default break-words pl-[13px] text-[11.5px] text-muted-foreground"
                title={provider.note}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <ProviderNote note={provider.note} />
              </div>
            ) : null}
          </div>
        </div>

        <div
          className="flex max-w-full shrink-0 flex-col items-stretch gap-1.5 pl-7 sm:flex-row sm:items-center sm:justify-end sm:pl-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            data-provider-card-management-actions="true"
            className="flex min-w-0 flex-wrap items-center justify-end gap-0.5"
          >
            {displayState !== "healthy" ? (
              // 半开态语义：跳过试探直接恢复。
              <Button
                onClick={() => onResetCircuit(provider)}
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                disabled={circuitResetting}
              >
                {circuitResetting ? "处理中…" : "解除熔断"}
              </Button>
            ) : null}

            {iqQuarantined && onClearIqQuarantine ? (
              <Button
                onClick={() => onClearIqQuarantine(provider)}
                variant="ghost"
                size="sm"
                className="h-6 whitespace-nowrap px-1.5 text-[11px] font-medium text-purple-700 hover:bg-purple-500/10 hover:text-purple-800 dark:text-purple-300 dark:hover:text-purple-200"
                disabled={iqQuarantineClearing}
              >
                {iqQuarantineClearing ? "处理中…" : "解除智商熔断"}
              </Button>
            ) : null}

            {onToggleEnabled ? (
              <Button
                onClick={() => onToggleEnabled(provider)}
                variant="ghost"
                size="sm"
                className={cn(
                  "h-6 px-1.5 text-[11px]",
                  provider.enabled
                    ? "text-muted-foreground hover:text-foreground"
                    : "font-medium text-primary hover:bg-primary/10 hover:text-primary"
                )}
                title={provider.enabled ? "禁用" : "启用"}
              >
                {provider.enabled ? "禁用" : "启用"}
              </Button>
            ) : null}

            <Button
              onClick={() => onEdit(provider)}
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-1.5 text-[11px] text-foreground/90 hover:text-foreground"
              title="编辑"
            >
              <Pencil className="h-3 w-3" />
              编辑
            </Button>

            <div
              data-provider-card-secondary-actions="true"
              className="flex flex-wrap items-center justify-end gap-0.5"
            >
              {onTestAvailability ? (
                <Button
                  onClick={() => onTestAvailability(provider)}
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  disabled={testAvailabilityLoading}
                  title="测试供应商可用性"
                >
                  <Zap className="h-3 w-3" />
                  {testAvailabilityLoading ? "测试中…" : "测试"}
                </Button>
              ) : null}

              {onManageModels ? (
                <Button
                  onClick={() => onManageModels(provider)}
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  title="管理模型目录"
                >
                  <Library className="h-3 w-3" aria-hidden="true" />
                  模型
                </Button>
              ) : null}

              {onDuplicate ? (
                <Button
                  onClick={() => onDuplicate(provider)}
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  disabled={duplicateLoading}
                  title="复制"
                >
                  <Copy className="h-3 w-3" />
                  {duplicateLoading ? "复制中…" : "复制"}
                </Button>
              ) : null}

              {onShare ? (
                <Button
                  onClick={() => onShare(provider)}
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  disabled={shareLoading || provider.source_provider_id != null}
                  title={
                    provider.source_provider_id != null
                      ? "该转译供应商引用了另一个供应商，无法独立分享"
                      : "分享供应商"
                  }
                >
                  <Share2 className="h-3 w-3" />
                  {shareLoading ? "处理中…" : "分享"}
                </Button>
              ) : null}

              <Button
                onClick={() => onDelete(provider)}
                variant="ghost"
                size="sm"
                className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                title="删除"
              >
                <Trash2 className="h-3 w-3" />
                删除
              </Button>
            </div>
          </div>

          {trailingContent ? (
            <div
              data-provider-card-edge-action="true"
              className="flex w-14 shrink-0 items-center justify-end border-t border-line-subtle pt-1.5 sm:border-l sm:border-t-0 sm:pl-2 sm:pt-0"
            >
              <EdgeAction>{trailingContent}</EdgeAction>
            </div>
          ) : null}
        </div>
        <ProviderAvailabilityStrip
          timeline={availability}
          iqTimeline={iqTimeline}
          providerName={provider.name}
          onSelectIqRun={onSelectIqRun ? handleSelectIqRun : undefined}
          className="sm:pl-7"
        />
      </div>
      <ConfirmDialog
        open={resetConfirmOpen}
        title="确认重置 Codex 额度"
        description="使用 1 次 Codex 重置次数刷新该账号额度？"
        onClose={() => {
          if (resettingCodexQuota) return;
          setResetConfirmOpen(false);
        }}
        onConfirm={() => {
          void handleConfirmCodexReset();
        }}
        confirmLabel="确认重置"
        confirmingLabel="重置中…"
        confirming={resettingCodexQuota}
        disabled={!canResetCredit}
        confirmVariant="danger"
      />
    </>
  );
});

export const SortableProviderCard = memo(function SortableProviderCard(
  { highlighted, ...props }: SortableProviderCardProps & { highlighted?: boolean }
) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.provider.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const dragHandleProps = useMemo(() => ({ ...attributes, ...listeners }), [attributes, listeners]);

  return (
    <div ref={setNodeRef} style={style} className="relative" data-provider-id={props.provider.id}>
      <ProviderCard
        {...props}
        className={cn(
          highlighted && "border-l-2 border-l-primary bg-state-selected/35 pl-2",
          isDragging && "z-10 border border-line bg-surface-panel shadow-panel ring-1 ring-ring/30"
        )}
        dragHandleProps={dragHandleProps}
      />
    </div>
  );
});
