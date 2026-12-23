import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Code2, Columns2, Eye, Lock, LockOpen, RotateCcw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { IQ_JUDGE_MODE_LABELS, IQ_VERDICT_LABELS } from "../../constants/iqTest";
import {
  useProviderIqArtifactsQuery,
  useProviderIqArtifactSetProtectedMutation,
} from "../../query/iqTest";
import {
  providerIqArtifactPreviewUrlGet,
  type IqVerdict,
  type ProviderIqArtifactView,
} from "../../services/providers/iqTest";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import {
  isTrustedLoopbackPreviewUrl,
  parseIqPreviewDiagnosticMessage,
} from "../../utils/iqPreviewUrl";

const SAFE_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/u;
const PREVIEW_TOKEN_RE = /\/render\/([A-Za-z0-9_-]{8,128})$/u;
const MAX_RUNTIME_ERRORS = 5;

const ARTIFACT_TIME_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function extractPreviewToken(url: string): string | null {
  if (!isTrustedLoopbackPreviewUrl(url)) return null;
  const match = PREVIEW_TOKEN_RE.exec(url);
  return match ? match[1] : null;
}

function verdictDotClass(verdict: IqVerdict): string {
  switch (verdict) {
    case "pass":
      return "bg-emerald-500";
    case "degraded":
      return "bg-indigo-500";
    case "fail":
      return "bg-purple-600 dark:bg-purple-500";
    case "truncated":
      return "bg-amber-500";
    case "review":
      return "bg-sky-500";
    default:
      return "bg-muted-foreground/60";
  }
}

function verdictTextClass(verdict: IqVerdict): string {
  switch (verdict) {
    case "pass":
      return "text-emerald-700 dark:text-emerald-300";
    case "degraded":
      return "text-indigo-700 dark:text-indigo-300";
    case "fail":
      return "text-purple-700 dark:text-purple-300";
    case "truncated":
      return "text-amber-700 dark:text-amber-300";
    case "review":
      return "text-sky-700 dark:text-sky-300";
    default:
      return "text-muted-foreground";
  }
}

function safeThumbnailDataUrl(base64: string | null): string | null {
  if (!base64 || base64.length > 360_000 || !SAFE_BASE64_RE.test(base64)) return null;
  return `data:image/png;base64,${base64}`;
}

type PreviewUrlState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; url: string; token: string }
  | { status: "blocked"; url: string }
  | { status: "error"; message: string };

function ArtifactStage({
  artifact,
  viewMode,
  replayVersion,
  label,
  showProtectAction = false,
  protectPending = false,
  onToggleProtected,
}: {
  artifact: ProviderIqArtifactView;
  viewMode: "render" | "source";
  replayVersion: number;
  label?: string;
  showProtectAction?: boolean;
  protectPending?: boolean;
  onToggleProtected?: (artifact: ProviderIqArtifactView) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [previewState, setPreviewState] = useState<PreviewUrlState>({ status: "idle" });
  const [liveRuntimeErrors, setLiveRuntimeErrors] = useState<string[]>([]);

  useEffect(() => {
    setLiveRuntimeErrors([]);
    if (viewMode !== "render") {
      setPreviewState({ status: "idle" });
      return;
    }

    let cancelled = false;
    setPreviewState({ status: "loading" });

    providerIqArtifactPreviewUrlGet(artifact.id)
      .then((url) => {
        if (cancelled) return;
        const token = extractPreviewToken(url);
        if (!token) {
          setPreviewState({ status: "blocked", url });
          return;
        }
        setPreviewState({ status: "ready", url, token });
      })
      .catch((error) => {
        if (cancelled) return;
        setPreviewState({ status: "error", message: formatUnknownError(error) });
      });

    return () => {
      cancelled = true;
      setPreviewState({ status: "idle" });
      setLiveRuntimeErrors([]);
    };
  }, [artifact.id, replayVersion, viewMode]);

  const readyToken = previewState.status === "ready" ? previewState.token : null;
  useEffect(() => {
    if (viewMode !== "render" || !readyToken) return;
    const onMessage = (event: MessageEvent<unknown>) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const diagnostic = parseIqPreviewDiagnosticMessage(event.data, readyToken);
      if (!diagnostic || diagnostic.kind !== "error") return;
      const message = diagnostic.message.trim();
      if (!message) return;
      setLiveRuntimeErrors((current) => {
        if (current.includes(message) || current.length >= MAX_RUNTIME_ERRORS) return current;
        return [...current, message];
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [readyToken, viewMode]);

  const runtimeErrors = useMemo(() => {
    const persisted = Array.isArray(artifact.runtimeErrors) ? artifact.runtimeErrors : [];
    const seen = new Set<string>();
    const merged: Array<{ message: string; source: "persisted" | "live" }> = [];
    for (const raw of persisted) {
      const message = raw.trim();
      if (!message || seen.has(message)) continue;
      seen.add(message);
      merged.push({ message, source: "persisted" });
    }
    for (const raw of liveRuntimeErrors) {
      const message = raw.trim();
      if (!message || seen.has(message)) continue;
      seen.add(message);
      merged.push({ message, source: "live" });
    }
    return merged;
  }, [artifact.runtimeErrors, liveRuntimeErrors]);

  const hasLiveError = runtimeErrors.some((entry) => entry.source === "live");
  const hasPersistedError = runtimeErrors.some((entry) => entry.source === "persisted");

  return (
    <div className="flex min-w-0 flex-col border-b border-line-subtle pb-3 lg:border-b-0 lg:pb-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn("h-2 w-2 shrink-0 rounded-full", verdictDotClass(artifact.judgeVerdict))}
          />
          <span className="truncate font-medium text-foreground">
            {label ? `${label} · ` : ""}
            {artifact.caseName}
          </span>
          <span className="whitespace-nowrap rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
            {IQ_JUDGE_MODE_LABELS[artifact.judgeMode]}
          </span>
          {artifact.isProtected ? (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
              已保护
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
          {showProtectAction && onToggleProtected ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={artifact.isProtected ? `取消保护 ${artifact.caseName}` : `保护锁定 ${artifact.caseName}`}
              aria-pressed={artifact.isProtected}
              disabled={protectPending}
              onClick={() => onToggleProtected(artifact)}
              className="h-6 whitespace-nowrap px-1.5 font-sans text-[11px]"
            >
              {artifact.isProtected ? (
                <Lock className="h-3 w-3 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              ) : (
                <LockOpen className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{artifact.isProtected ? "取消保护" : "保护"}</span>
            </Button>
          ) : null}
          <span>{ARTIFACT_TIME_FORMATTER.format(new Date(artifact.createdAtMs))}</span>
          {artifact.judgeScore != null ? (
            <span className={cn("font-semibold", verdictTextClass(artifact.judgeVerdict))}>
              {artifact.judgeScore} 分
            </span>
          ) : null}
        </div>
      </div>

      <div className="relative h-[320px] w-full overflow-hidden rounded-md border border-line-subtle bg-surface-inset sm:h-[380px]">
        {viewMode === "source" ? (
          <pre className="h-full w-full overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-foreground scrollbar-overlay">
            <code>{artifact.contentText}</code>
          </pre>
        ) : previewState.status === "ready" ? (
          <iframe
            ref={iframeRef}
            key={`${artifact.id}-${replayVersion}-${previewState.url}`}
            title={`${artifact.caseName} 沙箱预览`}
            sandbox="allow-scripts"
            src={previewState.url}
            referrerPolicy="no-referrer"
            className="h-full w-full border-0 bg-white"
          />
        ) : previewState.status === "blocked" ? (
          <div
            role="alert"
            className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-rose-700 dark:text-rose-300"
          >
            <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="font-medium">已拦截非受信任的预览地址，未加载沙箱画面</span>
            <span className="text-muted-foreground">仅允许加载受信任的本地 127.0.0.1 回环预览地址。</span>
          </div>
        ) : previewState.status === "error" ? (
          <div
            role="alert"
            className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-rose-700 dark:text-rose-300"
          >
            <span className="font-medium">预览加载失败</span>
            <span className="text-muted-foreground">{previewState.message}</span>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>正在准备隔离沙箱预览…</span>
          </div>
        )}
      </div>

      {runtimeErrors.length > 0 ? (
        <details
          data-testid="artifact-runtime-errors"
          className="mt-2 rounded-md border border-amber-500/35 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              运行期报错（{runtimeErrors.length}）
            </span>
            <span className="text-[11px] font-normal text-amber-700/85 dark:text-amber-300/80">
              {hasLiveError && hasPersistedError
                ? "历史记录 + 实时捕获"
                : hasLiveError
                  ? "实时捕获"
                  : "历史记录"}
            </span>
          </summary>
          <ul className="mt-2 space-y-1 border-t border-amber-500/20 pt-2 font-mono text-[11px] leading-relaxed text-foreground">
            {runtimeErrors.map((entry, index) => (
              <li key={`${entry.source}-${index}`} className="flex items-start gap-2 break-words">
                <span className="shrink-0 rounded bg-amber-500/15 px-1 py-px text-[10px] font-sans text-amber-800 dark:text-amber-300">
                  {entry.source === "live" ? "实时" : "历史"}
                </span>
                <span className="min-w-0 flex-1 break-words">{entry.message}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="mt-2 flex flex-wrap items-start justify-between gap-2 text-xs">
        <span className={cn("shrink-0 font-medium", verdictTextClass(artifact.judgeVerdict))}>
          {IQ_VERDICT_LABELS[artifact.judgeVerdict]}
        </span>
        <span className="min-w-0 flex-1 text-right text-muted-foreground">
          {artifact.judgeReason || "无评语"}
        </span>
      </div>
    </div>
  );
}

export function IqArtifactGalleryPane({
  providerId,
  focusRunId = null,
}: {
  providerId: number;
  focusRunId?: number | null;
}) {
  const artifactsQuery = useProviderIqArtifactsQuery(providerId, 50);
  const protectMutation = useProviderIqArtifactSetProtectedMutation();
  const artifacts = useMemo(() => artifactsQuery.data ?? [], [artifactsQuery.data]);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [compareId, setCompareId] = useState<number | null>(null);
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [viewMode, setViewMode] = useState<"render" | "source">("render");
  const [replayVersion, setReplayVersion] = useState(0);
  const [pendingProtectId, setPendingProtectId] = useState<number | null>(null);

  useEffect(() => {
    if (artifacts.length === 0) {
      setSelectedId(null);
      setCompareId(null);
      setCompareEnabled(false);
      return;
    }

    if (focusRunId != null) {
      const matched = artifacts.find((item) => item.runId === focusRunId);
      if (matched) {
        setSelectedId(matched.id);
        return;
      }
    }

    setSelectedId((current) =>
      current != null && artifacts.some((item) => item.id === current) ? current : artifacts[0].id
    );
  }, [artifacts, focusRunId]);

  const selectedArtifact = useMemo(
    () => artifacts.find((item) => item.id === selectedId) ?? artifacts[0] ?? null,
    [artifacts, selectedId]
  );

  const compareArtifact = useMemo(() => {
    if (!compareEnabled || !selectedArtifact) return null;
    if (
      compareId != null &&
      compareId !== selectedArtifact.id &&
      artifacts.some((item) => item.id === compareId)
    ) {
      return artifacts.find((item) => item.id === compareId) ?? null;
    }
    return artifacts.find((item) => item.id !== selectedArtifact.id) ?? null;
  }, [artifacts, compareEnabled, compareId, selectedArtifact]);

  if (artifactsQuery.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
        <Spinner size="sm" />
        <span>正在加载画图作品…</span>
      </div>
    );
  }

  if (artifactsQuery.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div role="alert" className="text-xs text-rose-700 dark:text-rose-300">
          画作列表读取失败：{formatUnknownError(artifactsQuery.error)}
        </div>
        <Button variant="secondary" size="sm" onClick={() => void artifactsQuery.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  if (artifacts.length === 0 || !selectedArtifact) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <EmptyState
          title="暂无画图作品"
          description="运行包含画图动效题（如鹈鹕骑自行车）的智商测试后，作品会保存在这里。"
        />
      </div>
    );
  }

  const handleToggleProtected = async (artifact: ProviderIqArtifactView) => {
    if (protectMutation.isPending) return;
    const nextProtected = !artifact.isProtected;
    setPendingProtectId(artifact.id);
    try {
      const updated = await protectMutation.mutateAsync({
        providerId: artifact.providerId,
        runId: artifact.runId,
        artifactId: artifact.id,
        isProtected: nextProtected,
      });
      if (!updated) {
        toast("画作不存在或未更新");
        return;
      }
      toast(nextProtected ? "已保护锁定该画作" : "已取消画作保护锁定");
    } catch (error) {
      toast(`更新画作保护状态失败：${formatUnknownError(error)}`);
    } finally {
      setPendingProtectId(null);
    }
  };

  const canCompare = artifacts.length >= 2;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[232px_minmax(0,1fr)] lg:overflow-hidden">
      {/* Artifact strip */}
      <aside
        aria-label="历史作品时间轴"
        className="shrink-0 border-b border-line-subtle bg-surface-inset/45 lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r scrollbar-overlay"
      >
        <div className="flex flex-nowrap gap-2 overflow-x-auto px-3 py-2.5 lg:flex-col lg:gap-0 lg:divide-y lg:divide-line-subtle/70 lg:overflow-x-visible lg:p-0">
          {artifacts.map((item) => {
            const active = item.id === selectedArtifact.id;
            const thumbUrl = safeThumbnailDataUrl(item.previewFramePngBase64);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(item.id)}
                className={cn(
                  "flex w-44 shrink-0 flex-col gap-1.5 rounded-md border px-2.5 py-2 text-left transition-colors lg:w-full lg:rounded-none lg:border-0 lg:px-3.5 lg:py-2.5",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-inset",
                  active
                    ? "border-line bg-state-selected text-state-selected-foreground"
                    : "border-line-subtle bg-transparent text-foreground hover:bg-state-hover/70"
                )}
              >
                <div className="flex items-start gap-2">
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={`${item.caseName} 缩略图`}
                      className="h-9 w-12 shrink-0 rounded-[3px] border border-line-subtle bg-white object-cover"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          verdictDotClass(item.judgeVerdict)
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                        {item.caseName}
                      </span>
                      {item.isProtected ? (
                        <Lock
                          className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-label="已保护"
                        />
                      ) : null}
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {ARTIFACT_TIME_FORMATTER.format(new Date(item.createdAtMs))}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="truncate text-muted-foreground">
                    {IQ_JUDGE_MODE_LABELS[item.judgeMode]}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono font-medium tabular-nums",
                      verdictTextClass(item.judgeVerdict)
                    )}
                  >
                    {item.judgeScore != null
                      ? `${item.judgeScore} 分`
                      : IQ_VERDICT_LABELS[item.judgeVerdict]}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main render & comparison stage */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-y-auto scrollbar-overlay">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-subtle px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              disabled={viewMode !== "render"}
              onClick={() => setReplayVersion((current) => current + 1)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              重播动画
            </Button>
            <Button
              type="button"
              variant={viewMode === "render" ? "primary" : "secondary"}
              size="sm"
              className="whitespace-nowrap"
              onClick={() => setViewMode("render")}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              渲染预览
            </Button>
            <Button
              type="button"
              variant={viewMode === "source" ? "primary" : "secondary"}
              size="sm"
              className="whitespace-nowrap"
              onClick={() => setViewMode("source")}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              源码查看
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              aria-pressed={selectedArtifact.isProtected}
              disabled={protectMutation.isPending && pendingProtectId === selectedArtifact.id}
              onClick={() => void handleToggleProtected(selectedArtifact)}
            >
              {selectedArtifact.isProtected ? (
                <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              ) : (
                <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {selectedArtifact.isProtected ? "已保护" : "保护锁定"}
            </Button>

            <Button
              type="button"
              variant={compareEnabled ? "primary" : "secondary"}
              size="sm"
              className="whitespace-nowrap"
              disabled={!canCompare}
              title={canCompare ? "对比两个时间点的作品" : "至少需要 2 份作品才能开启对比"}
              onClick={() => {
                setCompareEnabled((prev) => {
                  const next = !prev;
                  if (next) {
                    const fallback = artifacts.find((item) => item.id !== selectedArtifact.id);
                    setCompareId((current) =>
                      current != null && current !== selectedArtifact.id
                        ? current
                        : (fallback?.id ?? null)
                    );
                  }
                  return next;
                });
              }}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              双作品对比
            </Button>

            {compareEnabled && compareArtifact ? (
              <Select
                aria-label="选择对比作品"
                value={String(compareArtifact.id)}
                onChange={(event) => setCompareId(Number(event.currentTarget.value))}
                className="h-7 w-auto min-w-[180px] text-xs"
              >
                {artifacts
                  .filter((item) => item.id !== selectedArtifact.id)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {ARTIFACT_TIME_FORMATTER.format(new Date(item.createdAtMs))} · {item.caseName}
                      {item.judgeScore != null ? ` (${item.judgeScore}分)` : ""}
                    </option>
                  ))}
              </Select>
            ) : null}
          </div>
        </div>

        <div
          className={cn(
            "grid flex-1 gap-4 px-5 py-4",
            compareEnabled && compareArtifact ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
          )}
        >
          <ArtifactStage
            artifact={selectedArtifact}
            viewMode={viewMode}
            replayVersion={replayVersion}
            label={compareEnabled && compareArtifact ? "当前作品" : undefined}
          />
          {compareEnabled && compareArtifact ? (
            <ArtifactStage
              artifact={compareArtifact}
              viewMode={viewMode}
              replayVersion={replayVersion}
              label="对比作品"
              showProtectAction
              protectPending={protectMutation.isPending && pendingProtectId === compareArtifact.id}
              onToggleProtected={(target) => void handleToggleProtected(target)}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
