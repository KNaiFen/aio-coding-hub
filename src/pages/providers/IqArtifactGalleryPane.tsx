import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  Code2,
  Columns2,
  Eye,
  Film,
  Lock,
  LockOpen,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { IQ_JUDGE_MODE_LABELS, IQ_VERDICT_LABELS } from "../../constants/iqTest";
import {
  useIqTestCaseSetReferenceMutation,
  useProviderIqArtifactsQuery,
  useProviderIqArtifactSetProtectedMutation,
} from "../../query/iqTest";
import type { ProviderIqArtifactView } from "../../services/providers/iqTest";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import {
  IqArtifactStage,
  safeThumbnailDataUrl,
  type IqArtifactStageViewMode,
} from "./IqArtifactStage";
import { formatIqRunTime, verdictDotClass, verdictTextClass } from "./iqPresentation";

export function IqArtifactGalleryPane({
  providerId,
  focusRunId = null,
}: {
  providerId: number;
  focusRunId?: number | null;
}) {
  const artifactsQuery = useProviderIqArtifactsQuery(providerId, 50);
  const protectMutation = useProviderIqArtifactSetProtectedMutation();
  const setReferenceMutation = useIqTestCaseSetReferenceMutation();
  const artifacts = useMemo(() => artifactsQuery.data ?? [], [artifactsQuery.data]);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [compareId, setCompareId] = useState<number | null>(null);
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [viewMode, setViewMode] = useState<IqArtifactStageViewMode>("render");
  const [replayVersion, setReplayVersion] = useState(0);
  const [pendingProtectId, setPendingProtectId] = useState<number | null>(null);
  const [pendingReferenceId, setPendingReferenceId] = useState<number | null>(null);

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

  const handleSetAsReference = async (
    artifact: ProviderIqArtifactView,
    role: "high" | "low" = "high"
  ) => {
    if (setReferenceMutation.isPending) return;
    const referenceScore = artifact.judgeScore ?? (role === "low" ? 30 : 95);
    setPendingReferenceId(artifact.id);
    try {
      await setReferenceMutation.mutateAsync({
        caseUuid: artifact.caseUuid,
        referenceArtifactHtml: artifact.contentText,
        referenceScore,
        referenceRole: role,
      });
      toast(
        role === "low"
          ? `已设为「${artifact.caseName}」的低分反例（标杆分 ${referenceScore}）`
          : `已设为「${artifact.caseName}」的高分参考（标杆分 ${referenceScore}）`
      );
    } catch (error) {
      toast(
        `${role === "low" ? "设为低分反例" : "设为高分参考"}失败：${formatUnknownError(error)}`
      );
    } finally {
      setPendingReferenceId(null);
    }
  };

  const canCompare = artifacts.length >= 2;
  const hasSelectedSheet = Boolean(selectedArtifact.previewSheetBase64);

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
                      className="h-9 w-12 shrink-0 rounded-[3px] border border-line-subtle bg-white object-contain"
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
                      {formatIqRunTime(item.createdAtMs)}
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
              variant={viewMode === "sheet" ? "primary" : "secondary"}
              size="sm"
              className="whitespace-nowrap"
              disabled={!hasSelectedSheet && viewMode !== "sheet"}
              title={
                hasSelectedSheet
                  ? "查看裁判实际看到的连续多帧切片"
                  : "该历史作品未保存裁判实拍多帧切片"
              }
              onClick={() => setViewMode("sheet")}
            >
              <Film className="h-3.5 w-3.5" aria-hidden="true" />
              裁判切片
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
              disabled={
                setReferenceMutation.isPending && pendingReferenceId === selectedArtifact.id
              }
              onClick={() => void handleSetAsReference(selectedArtifact, "high")}
            >
              <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
              设为高分参考
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              disabled={
                setReferenceMutation.isPending && pendingReferenceId === selectedArtifact.id
              }
              onClick={() => void handleSetAsReference(selectedArtifact, "low")}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              设为低分反例
            </Button>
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
                      {formatIqRunTime(item.createdAtMs)} · {item.caseName}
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
          <IqArtifactStage
            artifact={selectedArtifact}
            viewMode={viewMode}
            replayVersion={replayVersion}
            label={compareEnabled && compareArtifact ? "当前作品" : undefined}
          />
          {compareEnabled && compareArtifact ? (
            <IqArtifactStage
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
