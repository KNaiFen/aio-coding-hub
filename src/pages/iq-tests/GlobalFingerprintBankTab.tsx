import { useMemo, useState } from "react";
import { Fingerprint, RefreshCw, Search, X } from "lucide-react";
import { toast } from "sonner";
import {
  useIqFingerprintBankStatusQuery,
  useIqFingerprintBankSyncMutation,
  useIqGlobalSettingsQuery,
  useIqGlobalSettingsSetMutation,
} from "../../query/iqTest";
import type { IqFingerprintBankModelOption } from "../../services/providers/iqTest";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { Input } from "../../ui/Input";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import { formatUnixSeconds } from "../../utils/formatters";
import { formatIqShortSha } from "../providers/iqPresentation";

type FamilyGroup = {
  familyId: string;
  familyName: string;
  models: IqFingerprintBankModelOption[];
};

export function GlobalFingerprintBankTab() {
  const [searchKeyword, setSearchKeyword] = useState("");

  const bankStatusQuery = useIqFingerprintBankStatusQuery();
  const globalSettingsQuery = useIqGlobalSettingsQuery();
  const syncMutation = useIqFingerprintBankSyncMutation();
  const saveGlobalMutation = useIqGlobalSettingsSetMutation();

  const isDesktopUnavailable = bankStatusQuery.isSuccess && bankStatusQuery.data === null;
  const bankStatus = bankStatusQuery.data ?? null;
  const globalSettings = globalSettingsQuery.data ?? null;

  const groupedFamilies = useMemo<FamilyGroup[]>(() => {
    const models = bankStatus?.models ?? [];
    const keyword = searchKeyword.trim().toLowerCase();
    const filtered = keyword
      ? models.filter(
          (item) =>
            item.id.toLowerCase().includes(keyword) ||
            item.displayName.toLowerCase().includes(keyword) ||
            item.family.toLowerCase().includes(keyword) ||
            item.familyName.toLowerCase().includes(keyword)
        )
      : models;

    const map = new Map<string, FamilyGroup>();
    for (const model of filtered) {
      const existing = map.get(model.family);
      if (existing) {
        existing.models.push(model);
      } else {
        map.set(model.family, {
          familyId: model.family,
          familyName: model.familyName,
          models: [model],
        });
      }
    }

    return Array.from(map.values())
      .map((group) => ({
        ...group,
        models: [...group.models].sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-CN")),
      }))
      .sort((a, b) => a.familyName.localeCompare(b.familyName, "zh-CN"));
  }, [bankStatus?.models, searchKeyword]);

  const matchedModelCount = useMemo(
    () => groupedFamilies.reduce((sum, group) => sum + group.models.length, 0),
    [groupedFamilies]
  );

  const handleSync = async () => {
    if (isDesktopUnavailable || syncMutation.isPending) return;
    try {
      const updated = await syncMutation.mutateAsync(Boolean(bankStatus?.ready));
      toast(updated.ready ? "指纹参考库已同步" : "指纹参考库仍未就绪");
    } catch (error) {
      toast(`同步指纹参考库失败：${formatUnknownError(error)}`);
    }
  };

  const handleToggleAutoSync = async (checked: boolean) => {
    if (!globalSettings || saveGlobalMutation.isPending) return;
    try {
      await saveGlobalMutation.mutateAsync({
        defaultJudgeProviderUuid: globalSettings.defaultJudgeProviderUuid,
        defaultJudgeModel: globalSettings.defaultJudgeModel,
        retentionDays: globalSettings.retentionDays,
        maxArtifactsPerProvider: globalSettings.maxArtifactsPerProvider,
        fingerprintAutoSyncEnabled: checked,
        fingerprintConcurrency: globalSettings.fingerprintConcurrency,
      });
      toast(checked ? "已开启每 24 小时自动更新参考库" : "已关闭自动更新参考库");
    } catch (error) {
      toast(`更新自动同步设置失败：${formatUnknownError(error)}`);
    }
  };

  const lastCheckLabel =
    globalSettings?.fingerprintLastSyncCheckAt != null
      ? formatUnixSeconds(globalSettings.fingerprintLastSyncCheckAt)
      : "尚未检查";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-overlay">
      {/* Telemetry summary row (frameless 1px divider) */}
      <div className="border-b border-line-subtle bg-surface-inset/35 px-5 py-3">
        {bankStatusQuery.isLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>正在读取指纹参考库状态…</span>
          </div>
        ) : bankStatusQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
            <span role="alert">读取指纹参考库失败：{formatUnknownError(bankStatusQuery.error)}</span>
            <Button variant="secondary" size="sm" onClick={() => void bankStatusQuery.refetch()}>
              重试
            </Button>
          </div>
        ) : (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">就绪状态</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 font-medium">
                {isDesktopUnavailable ? (
                  <span className="text-muted-foreground">仅桌面应用支持</span>
                ) : bankStatus?.ready ? (
                  <>
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span className="text-emerald-700 dark:text-emerald-300">已就绪</span>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    <span className="text-amber-700 dark:text-amber-300">未同步</span>
                  </>
                )}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">覆盖模型数</dt>
              <dd className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-foreground">
                {bankStatus ? bankStatus.modelCount : "—"}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">构建时间</dt>
              <dd className="mt-0.5 truncate font-mono text-xs tabular-nums text-foreground">
                {bankStatus?.builtAt || "—"}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">SHA-256 摘要</dt>
              <dd
                title={bankStatus?.sha256 ?? undefined}
                className="mt-0.5 truncate font-mono text-xs tabular-nums text-foreground"
              >
                {formatIqShortSha(bankStatus?.sha256)}
              </dd>
            </div>

            <div className="min-w-0 col-span-2 sm:col-span-1">
              <dt className="text-[11px] text-muted-foreground">上次自动检查</dt>
              <dd className="mt-0.5 truncate font-mono text-xs tabular-nums text-foreground">
                {globalSettingsQuery.isLoading ? "读取中…" : lastCheckLabel}
              </dd>
            </div>
          </dl>
        )}
      </div>

      {/* Actions bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {bankStatus?.ready || bankStatusQuery.isLoading || bankStatusQuery.isError || isDesktopUnavailable ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              disabled={isDesktopUnavailable || bankStatusQuery.isLoading || syncMutation.isPending}
              onClick={() => void handleSync()}
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  syncMutation.isPending && "animate-spin motion-reduce:animate-none"
                )}
                aria-hidden="true"
              />
              {syncMutation.isPending ? "同步中…" : "立即同步参考库"}
            </Button>
          ) : null}

          <div className="flex items-center gap-2 text-xs">
            <Switch
              checked={globalSettings?.fingerprintAutoSyncEnabled ?? false}
              onCheckedChange={(checked) => void handleToggleAutoSync(checked)}
              aria-label="每 24 小时自动更新参考库"
              disabled={
                !globalSettings ||
                globalSettingsQuery.isLoading ||
                globalSettingsQuery.isError ||
                saveGlobalMutation.isPending
              }
            />
            <span className="whitespace-nowrap font-medium text-foreground">
              每 24 小时自动更新参考库
            </span>
          </div>
        </div>

        {bankStatus?.ready ? (
          <div className="relative w-full min-w-[200px] sm:w-72">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="搜索指纹参考库模型"
              value={searchKeyword}
              onChange={(event) => setSearchKeyword(event.currentTarget.value)}
              placeholder="搜索模型 ID、展示名或家族…"
              className="pl-8 pr-8"
            />
            {searchKeyword ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearchKeyword("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Model catalog grouped by family */}
      <div className="px-5 py-4">
        {isDesktopUnavailable ? (
          <EmptyState
            icon={<Fingerprint className="h-6 w-6" aria-hidden="true" />}
            title="桌面端专用功能"
            description="请在 AIO Coding Hub 桌面应用中同步与浏览模型指纹参考库。"
          />
        ) : bankStatusQuery.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <Spinner size="sm" />
            <span>正在加载模型目录…</span>
          </div>
        ) : !bankStatus?.ready ? (
          <EmptyState
            variant="dashed"
            icon={<Fingerprint className="h-6 w-6" aria-hidden="true" />}
            title="尚未同步模型指纹参考库"
            description="通过应用代理下载离线参考库后，可按家族浏览全部支持模型并在定时测试中启用验真。"
            action={
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="whitespace-nowrap"
                disabled={syncMutation.isPending}
                onClick={() => void handleSync()}
              >
                <RefreshCw
                  className={cn(
                    "h-3.5 w-3.5",
                    syncMutation.isPending && "animate-spin motion-reduce:animate-none"
                  )}
                  aria-hidden="true"
                />
                {syncMutation.isPending ? "同步中…" : "立即同步参考库"}
              </Button>
            }
          />
        ) : groupedFamilies.length === 0 ? (
          <EmptyState
            title={searchKeyword.trim() ? "未找到匹配的模型" : "参考库暂无模型条目"}
            description={
              searchKeyword.trim()
                ? `没有匹配「${searchKeyword.trim()}」的模型 ID、展示名或家族。`
                : "可点击「立即同步参考库」重新获取最新目录。"
            }
            action={
              searchKeyword.trim() ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSearchKeyword("")}
                >
                  清空搜索
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="space-y-6">
            {searchKeyword.trim() ? (
              <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                筛选结果：{groupedFamilies.length} 个家族 · {matchedModelCount} 个模型
              </div>
            ) : null}

            {groupedFamilies.map((group) => (
              <section key={group.familyId} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-line-subtle pb-1.5">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <h2 className="truncate text-[13px] font-semibold text-foreground">
                      {group.familyName}
                    </h2>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {group.familyId}
                    </span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                    {group.models.length} 个模型
                  </span>
                </div>

                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-2.5">
                  {group.models.map((model) => (
                    <div
                      key={model.id}
                      className="min-w-0 rounded-md border border-line-subtle bg-surface-panel px-3 py-2"
                    >
                      <div
                        title={model.displayName}
                        className="truncate text-xs font-medium text-foreground"
                      >
                        {model.displayName}
                      </div>
                      <div
                        title={model.id}
                        className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground"
                      >
                        {model.id}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
