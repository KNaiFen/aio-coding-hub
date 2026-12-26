import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  Code2,
  Copy,
  Eye,
  Film,
  Lock,
  LockOpen,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { IQ_JUDGE_MODE_LABELS, IQ_VERDICT_LABELS } from "../../constants/iqTest";
import { copyText } from "../../services/clipboard";
import {
  providerIqArtifactPreviewUrlGet,
  type ProviderIqArtifactView,
} from "../../services/providers/iqTest";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import {
  isTrustedLoopbackPreviewUrl,
  parseIqPreviewDiagnosticMessage,
} from "../../utils/iqPreviewUrl";
import { formatIqRunTime, verdictDotClass, verdictTextClass } from "./iqPresentation";

const SAFE_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/u;
const PREVIEW_TOKEN_RE = /\/render\/([A-Za-z0-9_-]{8,128})$/u;
const MAX_RUNTIME_ERRORS = 5;

function extractPreviewToken(url: string): string | null {
  if (!isTrustedLoopbackPreviewUrl(url)) return null;
  const match = PREVIEW_TOKEN_RE.exec(url);
  return match ? match[1] : null;
}

export function safeThumbnailDataUrl(base64: string | null | undefined): string | null {
  if (!base64 || base64.length > 520_000 || !SAFE_BASE64_RE.test(base64)) return null;
  const mimeType = base64.startsWith("/9j/") ? "image/jpeg" : "image/png";
  return `data:${mimeType};base64,${base64}`;
}

type PreviewUrlState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; url: string; token: string }
  | { status: "blocked"; url: string }
  | { status: "error"; message: string };

export type IqArtifactStageViewMode = "render" | "source" | "sheet";

const DEFAULT_AUTO_FIT_HEIGHT_PX = 480;
const MIN_AUTO_FIT_HEIGHT_PX = 240;
const MAX_AUTO_FIT_HEIGHT_PX = 1400;

export type IqArtifactStageProps = {
  artifact: ProviderIqArtifactView;
  viewMode: IqArtifactStageViewMode;
  replayVersion: number;
  label?: string;
  providerBadge?: string;
  showProtectAction?: boolean;
  protectPending?: boolean;
  onToggleProtected?: (artifact: ProviderIqArtifactView) => void;
  showSetReferenceAction?: boolean;
  setReferencePending?: boolean;
  onSetAsReference?: (artifact: ProviderIqArtifactView) => void;
  showSetLowReferenceAction?: boolean;
  setLowReferencePending?: boolean;
  onSetAsLowReference?: (artifact: ProviderIqArtifactView) => void;
  showStageControls?: boolean;
  onReplayStage?: () => void;
  onViewModeChange?: (mode: IqArtifactStageViewMode) => void;
  stageHeightClassName?: string;
  autoFitHeight?: boolean;
  embedded?: boolean;
};

export function IqArtifactStage({
  artifact,
  viewMode,
  replayVersion,
  label,
  providerBadge,
  showProtectAction = false,
  protectPending = false,
  onToggleProtected,
  showSetReferenceAction = false,
  setReferencePending = false,
  onSetAsReference,
  showSetLowReferenceAction = false,
  setLowReferencePending = false,
  onSetAsLowReference,
  showStageControls = false,
  onReplayStage,
  onViewModeChange,
  stageHeightClassName = "h-[360px] sm:h-[480px]",
  autoFitHeight = true,
  embedded = false,
}: IqArtifactStageProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [previewState, setPreviewState] = useState<PreviewUrlState>({ status: "idle" });
  const [liveRuntimeErrors, setLiveRuntimeErrors] = useState<string[]>([]);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  useEffect(() => {
    setLiveRuntimeErrors([]);
    setMeasuredHeight(null);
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
      if (!diagnostic) return;
      if (diagnostic.kind === "resize") {
        if (!autoFitHeight) return;
        const clamped = Math.max(
          MIN_AUTO_FIT_HEIGHT_PX,
          Math.min(MAX_AUTO_FIT_HEIGHT_PX, Math.round(diagnostic.height))
        );
        setMeasuredHeight((current) =>
          current != null && Math.abs(current - clamped) < 2 ? current : clamped
        );
        return;
      }
      if (diagnostic.kind !== "error") return;
      const message = diagnostic.message.trim();
      if (!message) return;
      setLiveRuntimeErrors((current) => {
        if (current.includes(message) || current.length >= MAX_RUNTIME_ERRORS) return current;
        return [...current, message];
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [autoFitHeight, readyToken, viewMode]);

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
  const sheetUrl = useMemo(
    () => safeThumbnailDataUrl(artifact.previewSheetBase64),
    [artifact.previewSheetBase64]
  );

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col",
        !embedded && "border-b border-line-subtle pb-3 lg:border-b-0 lg:pb-0"
      )}
    >
      {embedded ? (
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1">
            {onViewModeChange ? (
              <>
                <button
                  type="button"
                  aria-pressed={viewMode === "render"}
                  onClick={() => onViewModeChange("render")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                    viewMode === "render"
                      ? "bg-state-selected font-medium text-state-selected-foreground"
                      : "text-muted-foreground hover:bg-state-hover hover:text-foreground"
                  )}
                >
                  <Eye className="h-3 w-3" aria-hidden="true" />
                  渲染预览
                </button>
                {sheetUrl ? (
                  <button
                    type="button"
                    aria-pressed={viewMode === "sheet"}
                    onClick={() => onViewModeChange("sheet")}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                      viewMode === "sheet"
                        ? "bg-state-selected font-medium text-state-selected-foreground"
                        : "text-muted-foreground hover:bg-state-hover hover:text-foreground"
                    )}
                  >
                    <Film className="h-3 w-3" aria-hidden="true" />
                    裁判切片
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-pressed={viewMode === "source"}
                  onClick={() => onViewModeChange("source")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                    viewMode === "source"
                      ? "bg-state-selected font-medium text-state-selected-foreground"
                      : "text-muted-foreground hover:bg-state-hover hover:text-foreground"
                  )}
                >
                  <Code2 className="h-3 w-3" aria-hidden="true" />
                  原始源码
                </button>
              </>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1 text-muted-foreground">
            {onReplayStage ? (
              <button
                type="button"
                aria-label={`重播 ${artifact.caseName}`}
                disabled={viewMode !== "render"}
                onClick={onReplayStage}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                  "hover:bg-state-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                )}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                重播
              </button>
            ) : null}
            {artifact.contentText ? (
              <button
                type="button"
                aria-label={`复制 ${artifact.caseName} 源码`}
                onClick={() => {
                  void copyText(artifact.contentText).then(
                    () => toast("画作源码已复制"),
                    () => toast("复制源码失败")
                  );
                }}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                复制源码
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                verdictDotClass(artifact.judgeVerdict)
              )}
            />
            <span className="truncate font-medium text-foreground">
              {label ? `${label} · ` : ""}
              {artifact.caseName}
            </span>
            {providerBadge ? (
              <span className="max-w-full truncate rounded border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[10.5px] font-medium text-foreground">
                {providerBadge}
              </span>
            ) : null}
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
          <div className="flex shrink-0 flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
            {showStageControls ? (
              <span className="inline-flex items-center gap-1 font-sans">
                {onReplayStage ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={label ? `重播 ${label}` : `重播 ${artifact.caseName}`}
                    disabled={viewMode !== "render"}
                    onClick={onReplayStage}
                    className="h-6 whitespace-nowrap px-1.5 text-[11px]"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    重播
                  </Button>
                ) : null}
                {onViewModeChange ? (
                  <>
                    {sheetUrl ? (
                      <Button
                        type="button"
                        variant={viewMode === "sheet" ? "secondary" : "ghost"}
                        size="sm"
                        aria-label={
                          label ? `查看 ${label} 裁判切片` : `查看 ${artifact.caseName} 裁判切片`
                        }
                        onClick={() =>
                          onViewModeChange(viewMode === "sheet" ? "render" : "sheet")
                        }
                        className="h-6 whitespace-nowrap px-1.5 text-[11px]"
                      >
                        <Film className="h-3 w-3" aria-hidden="true" />
                        切片
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={
                        viewMode === "render"
                          ? label
                            ? `查看 ${label} 源码`
                            : `查看 ${artifact.caseName} 源码`
                          : label
                            ? `渲染预览 ${label}`
                            : `渲染预览 ${artifact.caseName}`
                      }
                      onClick={() => onViewModeChange(viewMode === "render" ? "source" : "render")}
                      className="h-6 whitespace-nowrap px-1.5 text-[11px]"
                    >
                      {viewMode === "render" ? (
                        <>
                          <Code2 className="h-3 w-3" aria-hidden="true" />
                          源码
                        </>
                      ) : (
                        <>
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          预览
                        </>
                      )}
                    </Button>
                  </>
                ) : null}
              </span>
            ) : null}
            {showSetReferenceAction && onSetAsReference ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`将 ${label ?? artifact.caseName} 设为高分参考`}
                disabled={setReferencePending}
                onClick={() => onSetAsReference(artifact)}
                className="h-6 whitespace-nowrap px-1.5 font-sans text-[11px]"
              >
                <BookmarkCheck className="h-3 w-3" aria-hidden="true" />
                <span>设为高分</span>
              </Button>
            ) : null}
            {showSetLowReferenceAction && onSetAsLowReference ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`将 ${label ?? artifact.caseName} 设为低分反例`}
                disabled={setLowReferencePending}
                onClick={() => onSetAsLowReference(artifact)}
                className="h-6 whitespace-nowrap px-1.5 font-sans text-[11px]"
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                <span>设为低分</span>
              </Button>
            ) : null}
            {showProtectAction && onToggleProtected ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={
                  artifact.isProtected
                    ? `取消保护 ${label ?? artifact.caseName}`
                    : `保护锁定 ${label ?? artifact.caseName}`
                }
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
            <span>{formatIqRunTime(artifact.createdAtMs)}</span>
            {artifact.judgeScore != null ? (
              <span className={cn("font-semibold", verdictTextClass(artifact.judgeVerdict))}>
                {artifact.judgeScore} 分
              </span>
            ) : null}
          </div>
        </div>
      )}

      <div
        data-testid="iq-artifact-stage-viewport"
        style={
          autoFitHeight && viewMode === "render"
            ? { height: `${measuredHeight ?? DEFAULT_AUTO_FIT_HEIGHT_PX}px` }
            : undefined
        }
        className={cn(
          "relative w-full overflow-hidden rounded-md border border-line-subtle bg-surface-inset",
          !autoFitHeight
            ? stageHeightClassName
            : viewMode === "sheet"
              ? sheetUrl
                ? "h-auto"
                : "h-[220px]"
              : viewMode === "source"
                ? "h-auto"
                : null
        )}
      >
        {viewMode === "source" ? (
          <pre
            className={cn(
              "w-full overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-foreground scrollbar-overlay",
              autoFitHeight ? "max-h-[480px]" : "h-full"
            )}
          >
            <code>{artifact.contentText || "（空源码）"}</code>
          </pre>
        ) : viewMode === "sheet" ? (
          sheetUrl ? (
            <div
              className={cn(
                "flex w-full items-center justify-center bg-[#181d1c] p-2",
                !autoFitHeight && "h-full"
              )}
            >
              <img
                src={sheetUrl}
                alt={`${artifact.caseName} 裁判实拍多帧切片`}
                className={cn(
                  "rounded object-contain",
                  autoFitHeight ? "block h-auto w-full" : "max-h-full max-w-full"
                )}
              />
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-xs text-muted-foreground">
              <Film className="h-5 w-5 opacity-60" aria-hidden="true" />
              <span>该历史作品未保存裁判实拍多帧切片</span>
            </div>
          )
        ) : previewState.status === "ready" ? (
          <iframe
            ref={iframeRef}
            key={`${artifact.id}-${replayVersion}-${previewState.url}`}
            title={`${artifact.caseName} 沙箱预览`}
            sandbox="allow-scripts"
            src={previewState.url}
            referrerPolicy="no-referrer"
            className="block h-full w-full border-0 bg-white"
          />
        ) : previewState.status === "blocked" ? (
          <div
            role="alert"
            className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-rose-700 dark:text-rose-300"
          >
            <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="font-medium">已拦截非受信任的预览地址，未加载沙箱画面</span>
            <span className="text-muted-foreground">
              仅允许加载受信任的本地 127.0.0.1 回环预览地址。
            </span>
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
                <span className="shrink-0 rounded bg-amber-500/15 px-1 py-px font-sans text-[10px] text-amber-800 dark:text-amber-300">
                  {entry.source === "live" ? "实时" : "历史"}
                </span>
                <span className="min-w-0 flex-1 break-words">{entry.message}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {!embedded ? (
        <div className="mt-2.5 flex items-baseline gap-2.5 text-xs leading-relaxed">
          <span
            className={cn(
              "shrink-0 whitespace-nowrap font-semibold",
              verdictTextClass(artifact.judgeVerdict)
            )}
          >
            {IQ_VERDICT_LABELS[artifact.judgeVerdict]}
          </span>
          <p className="m-0 min-w-0 flex-1 break-words text-left text-muted-foreground">
            {artifact.judgeReason || "无评语"}
          </p>
        </div>
      ) : null}
    </div>
  );
}
