// Usage: Prompt templates view for a specific workspace.

import { Pencil, Trash2 } from "lucide-react";
import { useEffect, useMemo, useReducer } from "react";
import { toast } from "sonner";
import {
  usePromptDeleteMutation,
  usePromptSetEnabledMutation,
  usePromptUpsertMutation,
  usePromptsListQuery,
} from "../../query/prompts";
import { logToConsole } from "../../services/consoleLog";
import type { PromptSummary } from "../../services/workspace/prompts";
import type { CliKey } from "../../services/providers/providers";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { Dialog } from "../../ui/Dialog";
import { EmptyState } from "../../ui/EmptyState";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { Textarea } from "../../ui/Textarea";
import { cn } from "../../utils/cn";
import { AppErrorCodes } from "../../constants/appErrorCodes";
import { formatUnknownError, parseErrorCodeMessage } from "../../utils/errors";

function promptFileHint(cliKey: CliKey) {
  switch (cliKey) {
    case "claude":
      return "~/.claude/CLAUDE.md";
    case "codex":
      return "~/.codex/AGENTS.md";
    case "gemini":
      return "~/.gemini/GEMINI.md";
    case "grok":
      return "~/.grok/AGENTS.md";
    default:
      return "~";
  }
}

function previewContent(content: string) {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (!normalized) return "空内容";
  if (normalized.length <= 120) return normalized;
  return `${normalized.slice(0, 120)}…`;
}

function formatPromptSaveToast(raw: string) {
  const msg = raw.trim();
  const { error_code } = parseErrorCodeMessage(msg);

  if (error_code === AppErrorCodes.PROMPT_NAME_CONFLICT) {
    return "保存失败：名称重复（同一工作区下名称必须唯一）";
  }
  if (error_code === AppErrorCodes.PROMPT_NAME_REQUIRED) {
    return "保存失败：名称不能为空";
  }
  if (error_code === AppErrorCodes.DB_CONSTRAINT) {
    return "保存失败：数据库约束冲突（请检查名称是否重复）";
  }

  return `保存失败：${msg || "未知错误"}`;
}

export type PromptsViewProps = {
  workspaceId: number;
  cliKey: CliKey;
  isActiveWorkspace?: boolean;
};

type PromptsViewState = {
  togglingId: number | null;
  deleteTarget: PromptSummary | null;
  dialogOpen: boolean;
  editTarget: PromptSummary | null;
  name: string;
  content: string;
};

type PromptsViewAction =
  | { type: "openCreateDialog" }
  | { type: "openEditDialog"; prompt: PromptSummary }
  | { type: "setDialogOpen"; open: boolean }
  | { type: "setName"; name: string }
  | { type: "setContent"; content: string }
  | { type: "setTogglingId"; promptId: number | null }
  | { type: "setDeleteTarget"; prompt: PromptSummary | null };

const INITIAL_PROMPTS_VIEW_STATE: PromptsViewState = {
  togglingId: null,
  deleteTarget: null,
  dialogOpen: false,
  editTarget: null,
  name: "",
  content: "",
};

function promptsViewReducer(state: PromptsViewState, action: PromptsViewAction): PromptsViewState {
  switch (action.type) {
    case "openCreateDialog":
      return {
        ...state,
        dialogOpen: true,
        editTarget: null,
        name: "",
        content: "",
      };
    case "openEditDialog":
      return {
        ...state,
        dialogOpen: true,
        editTarget: action.prompt,
        name: action.prompt.name,
        content: action.prompt.content,
      };
    case "setDialogOpen":
      return action.open
        ? { ...state, dialogOpen: true }
        : { ...state, dialogOpen: false, editTarget: null, name: "", content: "" };
    case "setName":
      return { ...state, name: action.name };
    case "setContent":
      return { ...state, content: action.content };
    case "setTogglingId":
      return { ...state, togglingId: action.promptId };
    case "setDeleteTarget":
      return { ...state, deleteTarget: action.prompt };
  }
}

export function PromptsView({ workspaceId, cliKey, isActiveWorkspace = true }: PromptsViewProps) {
  const promptsQuery = usePromptsListQuery(workspaceId);
  const upsertMutation = usePromptUpsertMutation(workspaceId);
  const toggleMutation = usePromptSetEnabledMutation(workspaceId);
  const deleteMutation = usePromptDeleteMutation(workspaceId);

  const items: PromptSummary[] = promptsQuery.data ?? [];
  const loading = promptsQuery.isFetching;
  const saving = upsertMutation.isPending || toggleMutation.isPending || deleteMutation.isPending;
  const [state, dispatch] = useReducer(promptsViewReducer, INITIAL_PROMPTS_VIEW_STATE);
  const { togglingId, deleteTarget, dialogOpen, editTarget, name, content } = state;

  const fileHint = useMemo(() => promptFileHint(cliKey), [cliKey]);

  useEffect(() => {
    if (!promptsQuery.error) return;
    logToConsole("error", "加载提示词失败", {
      error: String(promptsQuery.error),
      workspace_id: workspaceId,
    });
    toast("加载失败：请查看控制台日志");
  }, [promptsQuery.error, workspaceId]);

  async function save() {
    if (saving) return;
    try {
      const next = await upsertMutation.mutateAsync({
        promptId: editTarget?.id ?? null,
        name,
        content,
        enabled: editTarget?.enabled ?? false,
      });

      if (!next) {
        return;
      }

      logToConsole(editTarget ? "info" : "info", editTarget ? "更新提示词" : "新增提示词", {
        id: next.id,
        workspace_id: workspaceId,
        enabled: next.enabled,
      });

      toast(editTarget ? "提示词已更新" : "提示词已新增");
      dispatch({ type: "setDialogOpen", open: false });
    } catch (err) {
      const msg = formatUnknownError(err);
      logToConsole("error", "保存提示词失败", { error: msg, workspace_id: workspaceId });
      toast(formatPromptSaveToast(msg));
    }
  }

  async function toggleEnabled(target: PromptSummary, enabled: boolean) {
    if (togglingId != null) return;
    dispatch({ type: "setTogglingId", promptId: target.id });
    try {
      const next = await toggleMutation.mutateAsync({ promptId: target.id, enabled });
      if (!next) {
        return;
      }

      logToConsole("info", "切换提示词启用状态", {
        id: next.id,
        workspace_id: workspaceId,
        enabled: next.enabled,
      });

      if (next.enabled) {
        toast(
          isActiveWorkspace ? `已启用并同步到 ${fileHint}` : "已启用（非当前工作区，不会同步）"
        );
      } else {
        toast(isActiveWorkspace ? "已停用并同步" : "已停用");
      }
    } catch (err) {
      logToConsole("error", "切换提示词启用状态失败", {
        error: String(err),
        id: target.id,
        workspace_id: workspaceId,
      });
      toast(`操作失败：${String(err)}`);
    } finally {
      dispatch({ type: "setTogglingId", promptId: null });
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    if (saving) return;
    const target = deleteTarget;
    try {
      const ok = await deleteMutation.mutateAsync(target.id);
      if (!ok) {
        return;
      }
      logToConsole("info", "删除提示词", { id: target.id, workspace_id: workspaceId });
      toast("已删除");
      dispatch({ type: "setDeleteTarget", prompt: null });
    } catch (err) {
      logToConsole("error", "删除提示词失败", { error: String(err), id: target.id });
      toast(`删除失败：${String(err)}`);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono tabular-nums text-xs text-muted-foreground">
            {loading ? "加载中…" : `共 ${items.length} 条`}
          </span>
          {isActiveWorkspace ? (
            <span className="text-xs text-muted-foreground">{`启用后会写入 ${fileHint}`}</span>
          ) : (
            <span className="text-xs text-muted-foreground">
              非当前工作区：仅写入数据库，不触发同步
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => dispatch({ type: "openCreateDialog" })}
            variant="primary"
          >
            新增提示词
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner size="sm" />
          加载中…
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="暂无提示词"
          description="点击右上角「新增提示词」创建第一条。"
          variant="dashed"
        />
      ) : (
        <div className="space-y-2">
          {items.map((prompt) => (
            <Card key={prompt.id} padding="sm" className="transition-colors hover:border-line">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="truncate text-[13.5px] font-semibold text-foreground leading-tight">
                      {prompt.name}
                    </div>
                    {prompt.enabled ? (
                      <span className="inline-flex shrink-0 items-center rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        已启用
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center rounded-md border border-line-subtle bg-surface-inset px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        未启用
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {previewContent(prompt.content)}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">启用</span>
                    <Switch
                      checked={prompt.enabled}
                      disabled={togglingId === prompt.id}
                      onCheckedChange={(next) => void toggleEnabled(prompt, next)}
                    />
                  </div>

                  <div className="h-5 w-px bg-line-subtle" />

                  <div className="flex items-center gap-1">
                    <Button
                      onClick={() => dispatch({ type: "openEditDialog", prompt })}
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 p-0 text-muted-foreground hover:bg-state-hover hover:text-foreground"
                      aria-label="Edit"
                      title="编辑"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      onClick={() => dispatch({ type: "setDeleteTarget", prompt })}
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      aria-label="Delete"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        title={editTarget ? "编辑提示词" : "新增提示词"}
        description={
          isActiveWorkspace ? `启用后会同步到 ${fileHint}` : "非当前工作区：保存不会触发同步"
        }
        onOpenChange={(open) => {
          dispatch({ type: "setDialogOpen", open });
        }}
        className="w-[90vw] max-w-5xl"
      >
        <div className="grid gap-4">
          <FormField label="名称">
            {(id) => (
              <Input
                id={id}
                value={name}
                onChange={(e) => dispatch({ type: "setName", name: e.currentTarget.value })}
              />
            )}
          </FormField>
          <FormField label="内容">
            {(id) => (
              <Textarea
                id={id}
                value={content}
                onChange={(e) => dispatch({ type: "setContent", content: e.currentTarget.value })}
                mono
                className="min-h-[16rem] max-h-[50vh] lg:min-h-[24rem]"
              />
            )}
          </FormField>

          <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
            <Button
              onClick={() => dispatch({ type: "setDialogOpen", open: false })}
              variant="secondary"
            >
              取消
            </Button>
            <Button
              onClick={() => void save()}
              variant="primary"
              disabled={saving || !name.trim()}
              className={cn(saving ? "opacity-80" : "")}
            >
              {saving ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={deleteTarget != null}
        title="确认删除提示词"
        description={deleteTarget ? `将删除：${deleteTarget.name}` : undefined}
        onOpenChange={(open) => {
          if (!open) dispatch({ type: "setDeleteTarget", prompt: null });
        }}
        className="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              onClick={() => dispatch({ type: "setDeleteTarget", prompt: null })}
              variant="secondary"
            >
              取消
            </Button>
            <Button
              onClick={() => void confirmDelete()}
              variant="danger"
              disabled={!deleteTarget || saving}
            >
              {saving ? "删除中…" : "确认删除"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
