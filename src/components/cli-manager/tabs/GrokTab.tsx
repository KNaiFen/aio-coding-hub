import type { EnvConflict } from "../../../services/cli/envConflicts";
import type {
  GrokApiBackend,
  GrokConfigState,
  GrokProxyPreferences,
  SimpleCliInfo,
} from "../../../services/cli/cliManager";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { Input } from "../../../ui/Input";
import { RadioGroup } from "../../../ui/RadioGroup";
import { SettingsRow } from "../../../ui/SettingsRow";
import { Switch } from "../../../ui/Switch";
import { CliInfoGrid, CliInfoTile } from "../CliInfoGrid";
import { CliStatusHeader } from "../CliStatusHeader";
import { AlertTriangle, ExternalLink, FileJson, FolderOpen, Settings, Terminal } from "lucide-react";

export type CliManagerAvailability = "checking" | "available" | "unavailable";

export type CliManagerGrokTabProps = {
  grokAvailable: CliManagerAvailability;
  grokLoading: boolean;
  grokInfo: SimpleCliInfo | null;
  grokConfigLoading: boolean;
  grokConfigSaving: boolean;
  grokConfig: GrokConfigState | null;
  grokConfigError: string | null;
  preferencesDraft: GrokProxyPreferences;
  envConflicts: EnvConflict[] | null;
  envConflictsLoading: boolean;
  envConflictsError: string | null;
  refreshGrok: () => Promise<void> | void;
  openGrokConfigDir: () => Promise<void> | void;
  setModelIdDraft: (modelId: string) => void;
  setApiBackendDraft: (apiBackend: GrokApiBackend) => void;
  setContextWindowDraft: (contextWindow: number | null) => void;
  setTelemetryDraft: (telemetry: boolean | null) => void;
  setSupportsBackendSearchDraft: (supportsBackendSearch: boolean | null) => void;
  persistModelId: (modelId: string) => Promise<void> | void;
  persistApiBackend: (apiBackend: GrokApiBackend) => Promise<void> | void;
  persistContextWindow: (contextWindow: number | null) => Promise<void> | void;
  persistTelemetry: (telemetry: boolean | null) => Promise<void> | void;
  persistSupportsBackendSearch: (supportsBackendSearch: boolean | null) => Promise<void> | void;
};

const PREFERENCE_SOURCE_LABELS: Record<GrokConfigState["preference_source"], string> = {
  existing_config: "现有 Grok 配置",
  fallback: "默认偏好",
  aio_settings: "AIO 已保存偏好",
};

function deriveConfigDir(configPath: string | undefined | null): string {
  if (!configPath) return "—";
  const normalized = configPath.trim().replace(/[\\/]+$/, "");
  const separatorIndex = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  if (separatorIndex < 0) return normalized;
  if (separatorIndex === 0) return normalized.slice(0, 1);
  return normalized.slice(0, separatorIndex);
}

function ProfileRow({
  label,
  profile,
  warnWhenConfigured = false,
  managedSlot = false,
}: {
  label: string;
  profile: string | null;
  warnWhenConfigured?: boolean;
  managedSlot?: boolean;
}) {
  const mayBypassGateway = warnWhenConfigured && profile != null && profile !== "aio";

  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2.5">
      <span className="text-sm text-secondary-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        <span className="max-w-full break-all font-mono text-xs text-muted-foreground">
          {profile ?? "未显式配置"}
        </span>
        {managedSlot ? (
          <span
            className={
              profile === "aio"
                ? "text-xs font-medium text-emerald-700 dark:text-emerald-400"
                : "text-xs font-medium text-amber-700 dark:text-amber-400"
            }
          >
            {profile === "aio" ? "已接管" : "未接管"}
          </span>
        ) : null}
        {mayBypassGateway ? (
          <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            可能绕过网关
          </span>
        ) : null}
      </div>
    </div>
  );
}

function GrokInfoGrid({
  grokConfig,
  grokInfo,
  activeConfigDirSummaryText,
  openGrokConfigDir,
  openDisabled,
}: {
  grokConfig: GrokConfigState;
  grokInfo: SimpleCliInfo | null;
  activeConfigDirSummaryText: string;
  openGrokConfigDir: () => Promise<void> | void;
  openDisabled: boolean;
}) {
  const configDir = deriveConfigDir(grokConfig.config_path);

  return (
    <CliInfoGrid className="mt-2">
      <CliInfoTile icon={<FolderOpen className="h-3 w-3" />} label="当前 .grok 目录">
        <div className="flex items-center gap-1.5">
          <div
            className="flex-1 truncate font-mono text-xs text-foreground"
            title={configDir}
          >
            {configDir}
          </div>
          <Button
            onClick={() => void openGrokConfigDir()}
            disabled={openDisabled}
            size="sm"
            variant="ghost"
            className="h-6 w-6 shrink-0 p-0"
            title="打开当前生效目录"
          >
            <ExternalLink className="h-3 w-3" />
          </Button>
        </div>
        {activeConfigDirSummaryText ? (
          <div className="mt-1 text-[11px] text-muted-foreground">{activeConfigDirSummaryText}</div>
        ) : null}
      </CliInfoTile>

      <CliInfoTile icon={<FileJson className="h-3 w-3" />} label="config.toml">
        <div
          className="truncate font-mono text-xs text-foreground"
          title={grokConfig.config_path}
        >
          {grokConfig.config_path}
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground">
          {grokConfig.file_exists ? "已存在" : "不存在（将自动创建）"}
        </div>
      </CliInfoTile>

      <CliInfoTile icon={<Terminal className="h-3 w-3" />} label="可执行文件">
        <div
          className="truncate font-mono text-xs text-foreground"
          title={grokInfo?.executable_path ?? "—"}
        >
          {grokInfo?.executable_path ?? "—"}
        </div>
      </CliInfoTile>

      <CliInfoTile icon={<Settings className="h-3 w-3" />} label="解析方式">
        <div
          className="truncate font-mono text-xs text-foreground"
          title={grokInfo?.resolved_via ?? "—"}
        >
          {grokInfo?.resolved_via ?? "—"}
        </div>
        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
          SHELL: {grokInfo?.shell ?? "—"}
        </div>
      </CliInfoTile>
    </CliInfoGrid>
  );
}

export function CliManagerGrokTab(props: CliManagerGrokTabProps) {
  const { grokAvailable, grokInfo, grokConfig, grokConfigError, preferencesDraft } = props;
  const existingPolicyFiles = grokConfig?.policy_files.filter((file) => file.exists) ?? [];
  const configUnavailable = grokConfigError != null || grokConfig == null;
  const configControlsDisabled =
    props.grokConfigLoading || props.grokConfigSaving || configUnavailable;
  const openConfigDisabled = grokAvailable !== "available" || configUnavailable;
  const loading = props.grokLoading || props.grokConfigLoading;

  const activeConfigDirSummaryText = grokConfig
    ? PREFERENCE_SOURCE_LABELS[grokConfig.preference_source]
    : "";

  return (
    <div className="space-y-4">
      <Card padding="none" className="overflow-hidden">
        <div className="flex flex-col gap-4 p-5">
          <CliStatusHeader
            title="Grok"
            icon={<Terminal className="h-6 w-6" />}
            availability={grokAvailable}
            info={grokInfo}
            loading={loading}
            saving={props.grokConfigSaving}
            onRefresh={() => void props.refreshGrok()}
            unknownVersionLabel="版本未知"
            wrapStatus={false}
            alert={
              grokInfo?.error ? (
                <span className="text-xs text-destructive">检测失败：{grokInfo.error}</span>
              ) : null
            }
          />

          {grokConfig ? (
            <GrokInfoGrid
              grokConfig={grokConfig}
              grokInfo={grokInfo}
              activeConfigDirSummaryText={activeConfigDirSummaryText}
              openGrokConfigDir={props.openGrokConfigDir}
              openDisabled={openConfigDisabled}
            />
          ) : null}
        </div>
      </Card>

      {grokConfigError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-400"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{grokConfigError}</span>
        </div>
      ) : null}

      <Card>
        <h3 className="mb-3 flex items-center gap-2 border-b border-line-subtle pb-3 text-sm font-semibold text-foreground">
          <Settings className="h-4 w-4 text-muted-foreground" />
          基础配置
        </h3>

        <div className="divide-y divide-line-subtle">
          <SettingsRow
            variant="cli"
            label="模型 ID (model_id)"
            subtitle="设置通过 AIO 网关使用 Grok 时的默认模型。模型 ID 不能为空。"
          >
            <Input
              value={preferencesDraft.model_id}
              onChange={(e) => props.setModelIdDraft(e.currentTarget.value)}
              onBlur={() => void props.persistModelId(preferencesDraft.model_id)}
              placeholder="例如 grok-4.5"
              aria-label="模型 ID (model_id)"
              className="font-mono w-[280px] max-w-full"
              disabled={configControlsDisabled}
              mono
            />
          </SettingsRow>

          <SettingsRow
            variant="cli"
            label="API 协议 (api_backend)"
            subtitle="选择与上游的通信协议。Responses 后端推荐用于服务端搜索能力。"
          >
            <RadioGroup
              name="grok-api-backend"
              ariaLabel="API 协议 (api_backend)"
              value={preferencesDraft.api_backend}
              onChange={(value) => {
                const backend = value === "chat_completions" ? "chat_completions" : "responses";
                props.setApiBackendDraft(backend);
                void props.persistApiBackend(backend);
              }}
              options={[
                { value: "responses", label: "Responses" },
                { value: "chat_completions", label: "Chat Completions" },
              ]}
              disabled={configControlsDisabled}
            />
          </SettingsRow>

          <SettingsRow
            variant="cli"
            label="context_window（可选）"
            subtitle="覆盖模型上下文窗口上限。留空表示不覆盖，使用 Grok 默认行为。"
          >
            <Input
              type="number"
              value={
                preferencesDraft.context_window != null
                  ? String(preferencesDraft.context_window)
                  : ""
              }
              onChange={(e) => {
                const n = Number(e.currentTarget.value.trim());
                const normalized = Number.isSafeInteger(n) && n > 0 ? n : null;
                props.setContextWindowDraft(normalized);
              }}
              onBlur={() =>
                void props.persistContextWindow(preferencesDraft.context_window ?? null)
              }
              placeholder="例如 500000"
              aria-label="context_window"
              className="font-mono w-[220px] max-w-full"
              disabled={configControlsDisabled}
              mono
            />
          </SettingsRow>

          <SettingsRow
            variant="cli"
            label="关闭客户端遥测 (features.telemetry)"
            subtitle="在 ~/.grok/config.toml 的 [features] 下设置 telemetry = false，关闭 Grok CLI 客户端遥测上报。留空表示不写入该项（交由 Grok 默认行为）。"
          >
            <Switch
              checked={preferencesDraft.telemetry === false}
              onCheckedChange={(checked) => {
                const next = checked ? false : null;
                props.setTelemetryDraft(next);
                void props.persistTelemetry(next);
              }}
              disabled={configControlsDisabled}
              aria-label="关闭客户端遥测"
            />
          </SettingsRow>

          <SettingsRow
            variant="cli"
            label="服务端搜索 (supports_backend_search)"
            subtitle="控制 AIO 网关模型配置是否声明 supports_backend_search = true（启用服务端 Web Search）。默认启用；关闭时显式写入 false。"
          >
            <Switch
              checked={preferencesDraft.supports_backend_search !== false}
              onCheckedChange={(checked) => {
                const next = checked ? true : false;
                props.setSupportsBackendSearchDraft(next);
                void props.persistSupportsBackendSearch(next);
              }}
              disabled={configControlsDisabled}
              aria-label="服务端搜索"
            />
          </SettingsRow>
        </div>

        <div className="mt-3 text-xs text-muted-foreground">
          Web Search 与图像能力将跟随同一网关模型配置。
        </div>
      </Card>

      <Card>
        <div className="mb-3 flex items-center gap-2 border-b border-line-subtle pb-3">
          <Settings className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold text-foreground">配置诊断</h3>
        </div>

        <div className="divide-y divide-line-subtle">
          <ProfileRow label="默认模型" profile={grokConfig?.default_profile ?? null} managedSlot />
          <ProfileRow
            label="会话摘要"
            profile={grokConfig?.session_summary_profile ?? null}
            managedSlot
          />
          <ProfileRow
            label="Web Search"
            profile={grokConfig?.web_search_profile ?? null}
            warnWhenConfigured
          />
          <ProfileRow
            label="图像描述"
            profile={grokConfig?.image_description_profile ?? null}
            warnWhenConfigured
          />
        </div>

        <div className="mt-4 rounded-xl border border-line-subtle bg-surface-inset/60 p-3 text-xs text-muted-foreground">
          {props.envConflictsLoading ? (
            "正在检查相关环境变量..."
          ) : props.envConflictsError ? (
            <span className="text-destructive">{props.envConflictsError}</span>
          ) : props.envConflicts && props.envConflicts.length > 0 ? (
            <div className="space-y-2">
              <div>检测到 {props.envConflicts.length} 个相关环境变量</div>
              <ul className="space-y-1">
                {props.envConflicts.map((conflict) => (
                  <li
                    key={`${conflict.var_name}:${conflict.source_type}:${conflict.source_path}`}
                    className="flex min-w-0 flex-wrap justify-between gap-2"
                  >
                    <span className="font-mono text-foreground">{conflict.var_name}</span>
                    <span className="min-w-0 break-all font-mono">{conflict.source_path}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            "未检测到相关环境变量"
          )}
        </div>

        <div className="mt-3 rounded-xl border border-line-subtle bg-surface-inset/60 p-3 text-xs text-muted-foreground">
          {existingPolicyFiles.length === 0 ? (
            "未检测到企业策略文件"
          ) : (
            <div className="space-y-2">
              <div>检测到 {existingPolicyFiles.length} 个企业策略文件</div>
              <ul className="space-y-1">
                {existingPolicyFiles.map((file) => (
                  <li key={`${file.kind}:${file.path}`} className="break-all font-mono">
                    {file.path}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
