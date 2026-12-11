// Usage: Session messages viewer. Backend command: `cli_sessions_messages_get`.

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowLeft, ChevronDown, ChevronUp, Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  type CliSessionsDisplayContentBlock,
  type CliSessionsDisplayMessage,
  type CliSessionsSource,
  type CliSessionsSessionSummary,
  escapeShellArg,
} from "../services/cli/cliSessions";
import { copyText } from "../services/clipboard";
import { useCliSessionsMessagesInfiniteQuery } from "../query/cliSessions";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { EmptyState } from "../ui/EmptyState";
import { ErrorState } from "../ui/ErrorState";
import { PageHeader } from "../ui/PageHeader";
import { Spinner } from "../ui/Spinner";
import { Switch } from "../ui/Switch";
import { cn } from "../utils/cn";
import {
  formatIsoDateTime,
  formatRelativeTimeFromUnixSeconds,
  formatUnixSeconds,
} from "../utils/formatters";

function normalizeSource(raw: string | undefined): CliSessionsSource | null {
  if (raw === "claude" || raw === "codex") return raw;
  return null;
}

function safeDecodeURIComponent(raw: string) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function buildResumeCommand(source: CliSessionsSource, sessionId: string) {
  const escapedId = escapeShellArg(sessionId);
  return source === "claude" ? `claude --resume ${escapedId}` : `codex resume ${escapedId}`;
}

function renderBlock(block: CliSessionsDisplayContentBlock, key: string) {
  if (block.type === "text") {
    return (
      <pre
        key={key}
        className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-foreground"
      >
        {block.text}
      </pre>
    );
  }

  if (block.type === "thinking") {
    return (
      <details key={key} className="rounded-lg border border-line-subtle bg-surface-inset">
        <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:text-foreground">
          思考过程
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-line-subtle/70 px-3 py-2 font-mono text-xs leading-relaxed text-muted-foreground">
          {block.thinking}
        </pre>
      </details>
    );
  }

  if (block.type === "reasoning") {
    return (
      <details key={key} className="rounded-lg border border-line-subtle bg-surface-inset">
        <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:text-foreground">
          推理过程
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-line-subtle/70 px-3 py-2 font-mono text-xs leading-relaxed text-muted-foreground">
          {block.text}
        </pre>
      </details>
    );
  }

  if (block.type === "tool_use") {
    return (
      <details key={key} className="rounded-lg border border-line-subtle bg-surface-inset">
        <summary className="cursor-pointer select-none px-3 py-1.5 font-mono text-xs font-medium text-secondary-foreground transition-colors hover:text-foreground">
          Tool 调用：{block.name}
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-line-subtle/70 px-3 py-2 font-mono text-xs leading-relaxed text-secondary-foreground">
          {block.input}
        </pre>
      </details>
    );
  }

  if (block.type === "tool_result") {
    return (
      <details
        key={key}
        className={cn(
          "rounded-lg border bg-surface-inset",
          block.is_error ? "border-rose-500/30" : "border-line-subtle"
        )}
      >
        <summary
          className={cn(
            "cursor-pointer select-none px-3 py-1.5 text-xs font-medium transition-colors",
            block.is_error
              ? "text-rose-700 dark:text-rose-300"
              : "text-secondary-foreground hover:text-foreground"
          )}
        >
          Tool 结果{block.is_error ? "（错误）" : ""}
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-line-subtle/70 px-3 py-2 font-mono text-xs leading-relaxed text-secondary-foreground">
          {block.content}
        </pre>
      </details>
    );
  }

  if (block.type === "function_call") {
    return (
      <details key={key} className="rounded-lg border border-line-subtle bg-surface-inset">
        <summary className="cursor-pointer select-none px-3 py-1.5 font-mono text-xs font-medium text-secondary-foreground transition-colors hover:text-foreground">
          Function 调用：{block.name}
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-line-subtle/70 px-3 py-2 font-mono text-xs leading-relaxed text-secondary-foreground">
          {block.arguments}
        </pre>
      </details>
    );
  }

  if (block.type === "function_call_output") {
    return (
      <details key={key} className="rounded-lg border border-line-subtle bg-surface-inset">
        <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:text-foreground">
          Function 输出
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-line-subtle/70 px-3 py-2 font-mono text-xs leading-relaxed text-secondary-foreground">
          {block.output}
        </pre>
      </details>
    );
  }

  return null;
}

type MessageSide = "left" | "right" | "center";
type LoadedMessagesRange = {
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  loadedRangeText: string;
};

function loadedWindowStatus(range: LoadedMessagesRange) {
  if (range.hasPrevious && range.hasNext) return "可加载更早和更晚";
  if (range.hasPrevious) return "可加载更早";
  if (range.hasNext) return "可加载更晚";
  return "已加载完整会话";
}

function messageSide(roleRaw: string): MessageSide {
  const role = roleRaw.trim().toLowerCase();
  if (role === "user") return "right";
  if (role === "system") return "center";
  return "left";
}

function senderLabel(source: CliSessionsSource, roleRaw: string) {
  const role = roleRaw.trim().toLowerCase();
  if (role === "user") return "你";
  if (role === "assistant") return source === "claude" ? "Claude Code" : "Codex";
  if (role === "system") return "System";
  if (role.startsWith("tool")) return "Tool";
  return roleRaw || "unknown";
}

function avatarTextForRole(roleRaw: string) {
  const role = roleRaw.trim().toLowerCase();
  if (role === "user") return "我";
  if (role === "assistant") return "AI";
  if (role === "system") return "SYS";
  if (role.startsWith("tool")) return "TL";
  return "AI";
}

function SessionsMessagesInfoPanel({
  source,
  distro,
  session,
  filePath,
  range,
  showTimestamp,
  setShowTimestamp,
  showModel,
  setShowModel,
  onScrollToBottom,
  jumpBottomTitle,
  jumpBottomLabel,
}: {
  source: CliSessionsSource;
  distro: string | undefined;
  session: CliSessionsSessionSummary;
  filePath: string;
  range: LoadedMessagesRange;
  showTimestamp: boolean;
  setShowTimestamp: (next: boolean) => void;
  showModel: boolean;
  setShowModel: (next: boolean) => void;
  onScrollToBottom: () => void;
  jumpBottomTitle: string;
  jumpBottomLabel: string;
}) {
  const canCopyResume = Boolean(session.session_id?.trim());

  return (
    <Card
      padding="sm"
      className="flex flex-col gap-3 lg:min-h-0 lg:overflow-auto scrollbar-overlay"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-foreground">会话信息</div>
          <div className="mt-1 font-mono tabular-nums text-xs text-muted-foreground">
            {range.total > 0 ? (
              <span>
                {range.loadedRangeText}
                {`（${loadedWindowStatus(range)}）`}
              </span>
            ) : (
              <span>—</span>
            )}
          </div>
        </div>

        <Button size="sm" variant="secondary" onClick={onScrollToBottom} title={jumpBottomTitle}>
          <ArrowDown className="h-3.5 w-3.5" />
          {jumpBottomLabel}
        </Button>
      </div>

      <div className="rounded-xl border border-line-subtle bg-surface-panel p-3.5">
        <div className="text-xs font-semibold text-foreground">快速操作</div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={!canCopyResume}
            onClick={async () => {
              if (!session.session_id?.trim()) return;
              const cmd = buildResumeCommand(source, session.session_id);
              await copyText(cmd);
              toast("已复制恢复命令");
            }}
            title="复制恢复命令"
          >
            <Copy className="h-3.5 w-3.5" />
            复制恢复命令
          </Button>
          {session.session_id ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void copyText(session.session_id)}
              title="复制 Session ID"
            >
              复制 Session ID
            </Button>
          ) : null}
          {filePath ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void copyText(filePath)}
              title="复制文件路径"
            >
              复制文件路径
            </Button>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border border-line-subtle bg-surface-panel p-3.5">
        <div className="text-xs font-semibold text-foreground">显示选项</div>
        <div className="mt-2.5 space-y-2.5 text-xs text-muted-foreground">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <label
                htmlFor="switch-show-timestamp"
                className="font-medium text-foreground cursor-pointer"
              >
                显示时间
              </label>
              <div className="mt-0.5 text-[11px] text-muted-foreground">消息头部展示时间戳</div>
            </div>
            <Switch
              id="switch-show-timestamp"
              checked={showTimestamp}
              onCheckedChange={setShowTimestamp}
              size="sm"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <label
                htmlFor="switch-show-model"
                className="font-medium text-foreground cursor-pointer"
              >
                显示模型
              </label>
              <div className="mt-0.5 text-[11px] text-muted-foreground">消息头部展示模型名</div>
            </div>
            <Switch
              id="switch-show-model"
              checked={showModel}
              onCheckedChange={setShowModel}
              size="sm"
            />
          </div>
        </div>
      </div>

      <SessionsMessagesMetaCard
        source={source}
        distro={distro}
        session={session}
        filePath={filePath}
      />
    </Card>
  );
}

function SessionsMessagesMetaCard({
  source,
  distro,
  session,
  filePath,
}: {
  source: CliSessionsSource;
  distro: string | undefined;
  session: CliSessionsSessionSummary;
  filePath: string;
}) {
  return (
    <div className="rounded-xl border border-line-subtle bg-surface-panel p-3.5">
      <div className="text-xs font-semibold text-foreground">元信息</div>
      <div className="mt-2.5 space-y-2 text-xs text-muted-foreground">
        <div className="flex items-start justify-between gap-3">
          <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">来源</span>
          <span className="font-mono text-[11px] text-secondary-foreground">{source}</span>
        </div>
        {distro ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">环境</span>
            <span className="font-mono text-[11px] text-secondary-foreground">WSL: {distro}</span>
          </div>
        ) : null}
        {session.git_branch ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">分支</span>
            <span className="font-mono text-[11px] text-secondary-foreground">
              {session.git_branch}
            </span>
          </div>
        ) : null}
        {session.created_at != null ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">创建</span>
            <span className="text-right font-mono text-[11px] text-secondary-foreground">
              {formatUnixSeconds(session.created_at)}
            </span>
          </div>
        ) : null}
        {session.modified_at != null ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">更新</span>
            <span
              className="text-right font-mono text-[11px] text-secondary-foreground"
              title={formatUnixSeconds(session.modified_at)}
            >
              {formatRelativeTimeFromUnixSeconds(session.modified_at)}
            </span>
          </div>
        ) : null}
        {session.cli_version ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">
              CLI 版本
            </span>
            <span className="font-mono text-[11px] text-secondary-foreground">
              {session.cli_version}
            </span>
          </div>
        ) : null}
        {session.cwd ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">CWD</span>
            <span
              className="min-w-0 truncate text-right font-mono text-[11px] text-secondary-foreground"
              title={session.cwd}
            >
              {session.cwd}
            </span>
          </div>
        ) : null}
        {session.project_path ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">
              项目路径
            </span>
            <span
              className="min-w-0 truncate text-right font-mono text-[11px] text-secondary-foreground"
              title={session.project_path}
            >
              {session.project_path}
            </span>
          </div>
        ) : null}
        {filePath ? (
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-muted-foreground dark:text-muted-foreground">文件</span>
            <span
              className="min-w-0 truncate text-right font-mono text-[11px] text-secondary-foreground"
              title={filePath}
            >
              {filePath}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SessionMessageBubble({
  source,
  msg,
  index,
  globalIndex,
  showTimestamp,
  showModel,
}: {
  source: CliSessionsSource;
  msg: CliSessionsDisplayMessage;
  index: number;
  globalIndex: number;
  showTimestamp: boolean;
  showModel: boolean;
}) {
  const role = (msg.role || "unknown").trim() || "unknown";
  const side = messageSide(role);
  const timeText = showTimestamp && msg.timestamp ? formatIsoDateTime(msg.timestamp) : null;
  const modelText = showModel && msg.model ? msg.model : null;
  const messageKey = `${msg.uuid ?? "m"}:${index}`;
  const sender = senderLabel(source, role);
  const avatarText = avatarTextForRole(role);
  const avatarClass =
    side === "right"
      ? "border-state-selected-border bg-state-selected text-state-selected-foreground"
      : side === "left"
        ? role.toLowerCase().startsWith("tool")
          ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-line bg-surface-inset text-foreground"
        : "border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300";
  const bubbleClass =
    side === "right"
      ? "border-state-selected-border/75 bg-state-selected/45 text-foreground"
      : side === "center"
        ? "border-fuchsia-500/25 bg-fuchsia-500/10 text-foreground"
        : role.toLowerCase().startsWith("tool")
          ? "border-amber-500/25 bg-amber-500/10 text-foreground"
          : "border-line-subtle bg-surface-panel text-foreground";
  const roleTagClass =
    side === "right"
      ? "border-state-selected-border bg-state-selected text-state-selected-foreground"
      : side === "center"
        ? "border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300"
        : role.toLowerCase().startsWith("tool")
          ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-line-subtle bg-surface-inset text-secondary-foreground";

  return (
    <div className={cn("flex gap-2.5", side === "right" ? "justify-end" : "justify-start")}>
      {side === "left" ? (
        <div
          className={cn(
            "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold shadow-card",
            avatarClass
          )}
          aria-hidden="true"
          title={sender}
        >
          {avatarText}
        </div>
      ) : null}

      <div className={cn("min-w-0", side === "center" ? "w-full max-w-3xl" : "max-w-[85%]")}>
        <div
          className={cn(
            "rounded-xl border px-3.5 py-2.5 shadow-card",
            bubbleClass,
            side === "center" ? "mx-auto" : null
          )}
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-75">
                #{globalIndex}
              </span>
              <span
                className={cn(
                  "inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-semibold leading-none",
                  roleTagClass
                )}
              >
                {sender}
              </span>
              {modelText ? (
                <span className="truncate font-mono text-[10px] opacity-80">{modelText}</span>
              ) : null}
            </div>
            {timeText ? (
              <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-75">
                {timeText}
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            {msg.content.map((block, blockIdx) =>
              renderBlock(block, `${messageKey}:b:${blockIdx}`)
            )}
          </div>
        </div>
      </div>

      {side === "right" ? (
        <div
          className={cn(
            "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold shadow-card",
            avatarClass
          )}
          aria-hidden="true"
          title="你"
        >
          {avatarText}
        </div>
      ) : null}
    </div>
  );
}

function SessionsMessagesListCard({
  source,
  allMessages,
  globalStartIndex,
  containerRef,
  range,
  loading,
  loadingPrevious,
  loadingNext,
  onFetchPreviousPage,
  onFetchNextPage,
  onScrollToBottom,
  jumpBottomTitle,
  showTimestamp,
  showModel,
}: {
  source: CliSessionsSource;
  allMessages: CliSessionsDisplayMessage[];
  globalStartIndex: number;
  containerRef: RefObject<HTMLDivElement | null>;
  range: LoadedMessagesRange;
  loading: boolean;
  loadingPrevious: boolean;
  loadingNext: boolean;
  onFetchPreviousPage: () => void;
  onFetchNextPage: () => void;
  onScrollToBottom: () => void;
  jumpBottomTitle: string;
  showTimestamp: boolean;
  showModel: boolean;
}) {
  const rowVirtualizer = useVirtualizer({
    count: allMessages.length,
    getScrollElement: () => containerRef.current,
    getItemKey: (index) => allMessages[index]?.uuid ?? String(index),
    estimateSize: () => 150,
    overscan: 8,
  });

  return (
    <Card padding="none" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 border-b border-line-subtle px-4 py-2.5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <div className="font-mono tabular-nums">
          {range.total > 0 ? (
            <span>
              {loadedWindowStatus(range)} · {range.loadedRangeText}
            </span>
          ) : (
            <span>—</span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5 sm:shrink-0">
          <Button
            size="sm"
            variant="secondary"
            disabled={!range.hasPrevious || loading || loadingPrevious || loadingNext}
            onClick={onFetchPreviousPage}
            title="加载更早消息"
            aria-label="加载更早消息"
          >
            {loadingPrevious ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
            <span className="hidden xl:inline">加载更早</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!range.hasNext || loading || loadingPrevious || loadingNext}
            onClick={onFetchNextPage}
            title="加载更晚消息"
            aria-label="加载更晚消息"
          >
            {loadingNext ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span className="hidden xl:inline">加载更晚</span>
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={onScrollToBottom}
            className="h-7 w-7"
            title={jumpBottomTitle}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 scrollbar-overlay"
        style={{ overflowAnchor: "none" }}
      >
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Spinner />
          </div>
        ) : allMessages.length === 0 ? (
          <EmptyState title="此会话没有可显示的消息" variant="dashed" />
        ) : (
          <>
            <div className="py-2 text-center text-[11px] text-muted-foreground">
              — {range.hasPrevious ? "已加载窗口起点" : "会话开始"} —
            </div>
            <div
              className="mx-auto w-full max-w-4xl"
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                position: "relative",
              }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const msg = allMessages[virtualRow.index];
                const index = virtualRow.index;

                return (
                  <div
                    key={virtualRow.key}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                    className="pb-3"
                  >
                    <SessionMessageBubble
                      source={source}
                      msg={msg}
                      index={index}
                      globalIndex={globalStartIndex + index + 1}
                      showTimestamp={showTimestamp}
                      showModel={showModel}
                    />
                  </div>
                );
              })}
            </div>
            <div className="py-2 text-center text-[11px] text-muted-foreground">
              — {range.hasNext ? "已加载窗口终点" : "会话结束"} —
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

export function SessionsMessagesPage() {
  const params = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const source = normalizeSource(params.source);
  const projectId = params.projectId || "";
  const safeSource: CliSessionsSource = source ?? "claude";
  const distro = searchParams.get("distro") ?? undefined;

  const rawFilePath = params["*"] || "";
  const filePath = rawFilePath ? safeDecodeURIComponent(rawFilePath) : "";

  const location = useLocation();
  const sessionFromState = location.state?.session as CliSessionsSessionSummary | undefined;
  const session = sessionFromState ?? null;

  const containerRef = useRef<HTMLDivElement>(null);
  const [showTimestamp, setShowTimestamp] = useState<boolean>(true);
  const [showModel, setShowModel] = useState<boolean>(false);

  const enabled = source != null && session != null && filePath.trim().length > 0;
  const messagesQuery = useCliSessionsMessagesInfiniteQuery(safeSource, filePath, {
    enabled,
    fromEnd: false,
    wslDistro: distro,
  });
  const allMessages = useMemo(() => {
    return messagesQuery.data?.pages.flatMap((page) => page?.messages ?? []) ?? [];
  }, [messagesQuery.data]);
  const firstCachedPage = messagesQuery.data?.pages[0]?.page ?? 0;
  const firstCachedPageSize = messagesQuery.data?.pages[0]?.page_size ?? 50;
  const globalStartIndex = firstCachedPage * firstCachedPageSize;
  const total = messagesQuery.data?.pages[0]?.total ?? 0;
  const hasPrevious = messagesQuery.hasPreviousPage ?? false;
  const hasNext = messagesQuery.hasNextPage ?? false;
  const loading = messagesQuery.isLoading;
  const loadingPrevious = messagesQuery.isFetchingPreviousPage;
  const loadingNext = messagesQuery.isFetchingNextPage;
  const error = messagesQuery.error ? String(messagesQuery.error) : null;
  const canReachSessionEnd = !hasNext;
  const jumpBottomTitle = canReachSessionEnd ? "滚动到会话末尾" : "滚动到已加载底部";
  const jumpBottomLabel = canReachSessionEnd ? "到会话末尾" : "到已加载底部";

  const handleFetchPreviousPage = async () => {
    if (!hasPrevious || loading || loadingPrevious || loadingNext) return;
    await messagesQuery.fetchPreviousPage();
  };

  const handleFetchNextPage = async () => {
    if (!hasNext || loading || loadingPrevious || loadingNext) return;
    await messagesQuery.fetchNextPage();
  };

  const scrollToBottom = () => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, [source, filePath]);

  if (source == null) {
    return (
      <ErrorState
        title="无效来源"
        message="source 仅支持 claude / codex"
        onRetry={() => navigate("/sessions", { replace: true })}
      />
    );
  }

  if (!session) {
    return (
      <ErrorState
        title="会话信息缺失"
        message="无法获取会话元数据。请从会话列表页进入。"
        onRetry={() => {
          const backUrl = distro
            ? `/sessions/${source}/${encodeURIComponent(projectId)}?distro=${encodeURIComponent(distro)}`
            : `/sessions/${source}/${encodeURIComponent(projectId)}`;
          navigate(backUrl, { replace: true });
        }}
      />
    );
  }

  const backUrl = distro
    ? `/sessions/${source}/${encodeURIComponent(projectId)}?distro=${encodeURIComponent(distro)}`
    : `/sessions/${source}/${encodeURIComponent(projectId)}`;

  const title = session?.first_prompt?.trim() || session?.session_id || "Session";
  const subtitleParts: string[] = [];
  if (session?.session_id) subtitleParts.push(`Session ID：${session.session_id}`);
  if (session?.git_branch) subtitleParts.push(`分支：${session.git_branch}`);
  if (session?.model_provider) subtitleParts.push(`Provider：${session.model_provider}`);
  if (distro) subtitleParts.push(`WSL: ${distro}`);
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(" · ") : undefined;
  const loadedCount = allMessages.length;
  const loadedStart = total > 0 && loadedCount > 0 ? globalStartIndex + 1 : 0;
  const loadedEnd = globalStartIndex + loadedCount;
  const loadedRangeText =
    loadedStart > 0 ? `显示 ${loadedStart}-${loadedEnd}/${total} 条消息` : "—";
  const range: LoadedMessagesRange = {
    total,
    hasPrevious,
    hasNext,
    loadedRangeText,
  };

  return (
    <div className="flex min-h-0 flex-col gap-4 h-full overflow-hidden">
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <Button size="sm" variant="secondary" onClick={() => navigate(backUrl)}>
            <ArrowLeft className="h-3.5 w-3.5" />
            返回会话
          </Button>
        }
      />

      {error ? (
        <ErrorState
          title="加载消息失败"
          message={error}
          onRetry={() => void messagesQuery.refetch()}
        />
      ) : null}

      <div className="grid gap-3.5 lg:flex-1 lg:min-h-0 lg:grid-cols-[336px_1fr] lg:items-stretch lg:overflow-hidden">
        <SessionsMessagesInfoPanel
          source={source}
          distro={distro}
          session={session}
          filePath={filePath}
          range={range}
          showTimestamp={showTimestamp}
          setShowTimestamp={setShowTimestamp}
          showModel={showModel}
          setShowModel={setShowModel}
          onScrollToBottom={scrollToBottom}
          jumpBottomTitle={jumpBottomTitle}
          jumpBottomLabel={jumpBottomLabel}
        />

        <SessionsMessagesListCard
          source={source}
          allMessages={allMessages}
          globalStartIndex={globalStartIndex}
          containerRef={containerRef}
          range={range}
          loading={loading}
          loadingPrevious={loadingPrevious}
          loadingNext={loadingNext}
          onFetchPreviousPage={() => void handleFetchPreviousPage()}
          onFetchNextPage={() => void handleFetchNextPage()}
          onScrollToBottom={scrollToBottom}
          jumpBottomTitle={jumpBottomTitle}
          showTimestamp={showTimestamp}
          showModel={showModel}
        />
      </div>
    </div>
  );
}
