// Usage:
// - Rendered by `src/pages/SettingsPage.tsx` from the "数据与同步" section.
// - Configure model price alias rules used by backend request log cost calculation.

import { useCallback, useId, useMemo, useState, type SetStateAction } from "react";
import { toast } from "sonner";
import { cliShortItemsWith } from "../../constants/clis";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Input } from "../../ui/Input";
import { Select } from "../../ui/Select";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { QueryErrorCard } from "../shared/QueryErrorCard";
import { cn } from "../../utils/cn";
import { formatUnknownError } from "../../utils/errors";
import type { CliKey } from "../../services/providers/providers";
import {
  type ModelPriceAliasMatchType,
  type ModelPriceAliasRule,
  type ModelPriceAliases,
} from "../../services/usage/modelPrices";
import {
  useModelPriceAliasesQuery,
  useModelPriceAliasesSetMutation,
  useModelPricesListQuery,
} from "../../query/modelPrices";

const PRICING_CLI_SHORT_ITEMS = cliShortItemsWith("pricing");

const MATCH_TYPE_ITEMS: Array<{ key: ModelPriceAliasMatchType; label: string }> = [
  { key: "exact", label: "精确 (exact)" },
  { key: "wildcard", label: "通配符 (wildcard: 单个 *)" },
  { key: "prefix", label: "前缀 (prefix)" },
];

const EMPTY_ALIASES: ModelPriceAliases = { version: 2, rules: [] };

type RuleRow = ModelPriceAliasRule & { id: string };
type AliasesDraft = { version: number; rules: RuleRow[] };
type AliasesDraftState = { querySource: ModelPriceAliases | null; draft: AliasesDraft };

let ruleRowIdSeq = 0;

function nextRuleRowId() {
  ruleRowIdSeq += 1;
  return `rule-${ruleRowIdSeq}`;
}

function newRule(seed?: Partial<ModelPriceAliasRule>): ModelPriceAliasRule {
  return {
    cli_key: seed?.cli_key ?? "gemini",
    match_type: seed?.match_type ?? "prefix",
    pattern: seed?.pattern ?? "",
    target_model: seed?.target_model ?? "",
    enabled: seed?.enabled ?? true,
  };
}

function ruleRow(seed?: Partial<ModelPriceAliasRule>): RuleRow {
  return { ...newRule(seed), id: nextRuleRowId() };
}

function normalizeAliases(input: ModelPriceAliases | null | undefined): AliasesDraft {
  if (!input || typeof input !== "object") return { version: EMPTY_ALIASES.version, rules: [] };
  const version = Number.isFinite(input.version) ? input.version : EMPTY_ALIASES.version;
  const rules = Array.isArray(input.rules) ? input.rules : [];
  return {
    version,
    rules: rules.map((rule) =>
      rule && typeof rule === "object" ? ruleRow(rule) : ruleRow({ enabled: false })
    ),
  };
}

function serializeAliases(input: AliasesDraft): ModelPriceAliases {
  return {
    version: input.version,
    rules: input.rules.map(({ id: _id, ...rule }) => rule),
  };
}

function modelsDatalistId(cliKey: CliKey) {
  return `model-price-aliases-models-${cliKey}`;
}

function ModelPriceAliasesToolbar({
  enabledRuleCount,
  modelCountsByCli,
  loading,
  saving,
  blocked,
  addRule,
  refresh,
}: {
  enabledRuleCount: number;
  modelCountsByCli: Record<CliKey, number>;
  loading: boolean;
  saving: boolean;
  blocked: boolean;
  addRule: () => void;
  refresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
        <span className="font-medium text-foreground">启用 {enabledRuleCount} 条</span>
        <span aria-hidden="true" className="text-line-strong">
          ·
        </span>
        <span>
          模型数：Claude {modelCountsByCli.claude} / Codex {modelCountsByCli.codex} / Gemini{" "}
          {modelCountsByCli.gemini} / Grok {modelCountsByCli.grok}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={loading || saving || blocked}
          onClick={addRule}
        >
          新增规则
        </Button>
        <Button variant="secondary" size="sm" disabled={loading || saving} onClick={refresh}>
          刷新
        </Button>
      </div>
    </div>
  );
}

function ModelPriceAliasesDatalists({ modelsByCli }: { modelsByCli: Record<CliKey, string[]> }) {
  return (
    <>
      <datalist id={modelsDatalistId("claude")}>
        {modelsByCli.claude.map((m) => (
          <option key={`claude:${m}`} value={m}>
            {m}
          </option>
        ))}
      </datalist>
      <datalist id={modelsDatalistId("codex")}>
        {modelsByCli.codex.map((m) => (
          <option key={`codex:${m}`} value={m}>
            {m}
          </option>
        ))}
      </datalist>
      <datalist id={modelsDatalistId("gemini")}>
        {modelsByCli.gemini.map((m) => (
          <option key={`gemini:${m}`} value={m}>
            {m}
          </option>
        ))}
      </datalist>
      <datalist id={modelsDatalistId("grok")}>
        {modelsByCli.grok.map((m) => (
          <option key={`grok:${m}`} value={m}>
            {m}
          </option>
        ))}
      </datalist>
    </>
  );
}

function ModelPriceAliasesLoadingState() {
  return (
    <div className="flex items-center justify-center border-b border-line-subtle py-10">
      <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Spinner size="sm" />
        <span>加载规则中…</span>
      </div>
    </div>
  );
}

function ModelPriceAliasesEmptyState() {
  return (
    <div className="border-b border-line-subtle py-10 text-center">
      <div className="text-sm font-medium text-foreground">暂无规则</div>
      <div className="mt-1.5 text-xs text-muted-foreground">
        示例：Gemini 配置{" "}
        <code className="rounded bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-foreground">
          prefix gemini-3-flash
        </code>{" "}
        →{" "}
        <code className="rounded bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-foreground">
          gemini-3-flash-preview
        </code>
      </div>
    </div>
  );
}

function ModelPriceAliasRuleCard({
  rule,
  index,
  fieldIdPrefix,
  saving,
  updateRule,
  deleteRule,
}: {
  rule: RuleRow;
  index: number;
  fieldIdPrefix: string;
  saving: boolean;
  updateRule: (index: number, patch: Partial<ModelPriceAliasRule>) => void;
  deleteRule: (index: number) => void;
}) {
  const cliKey: CliKey = (rule?.cli_key as CliKey) ?? "gemini";
  const matchType: ModelPriceAliasMatchType = rule?.match_type ?? "prefix";
  const disabled = !rule?.enabled;
  const cliSelectId = `${fieldIdPrefix}-rule-${index}-cli`;
  const matchTypeSelectId = `${fieldIdPrefix}-rule-${index}-match-type`;
  const patternInputId = `${fieldIdPrefix}-rule-${index}-pattern`;
  const targetModelInputId = `${fieldIdPrefix}-rule-${index}-target-model`;

  return (
    <div
      className={cn(
        "group py-4 transition-colors",
        disabled ? "opacity-60" : "hover:bg-state-hover/25"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
            规则 #{index + 1}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">启用</span>
            <Switch
              size="sm"
              checked={!!rule?.enabled}
              onCheckedChange={(checked) => updateRule(index, { enabled: checked })}
              aria-label={`启用规则 ${index + 1}`}
            />
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
          onClick={() => {
            deleteRule(index);
            toast("已删除规则，点击「保存」生效");
          }}
        >
          删除
        </Button>
      </div>

      <div className="mt-3 grid items-start gap-3.5 lg:grid-cols-12">
        <div className="lg:col-span-2">
          <label
            htmlFor={cliSelectId}
            className="mb-1 block text-[11px] font-medium text-muted-foreground"
          >
            CLI
          </label>
          <Select
            id={cliSelectId}
            value={cliKey}
            onChange={(e) => updateRule(index, { cli_key: e.currentTarget.value as CliKey })}
            disabled={saving}
          >
            {PRICING_CLI_SHORT_ITEMS.map((it) => (
              <option key={it.key} value={it.key}>
                {it.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="lg:col-span-2">
          <label
            htmlFor={matchTypeSelectId}
            className="mb-1 block text-[11px] font-medium text-muted-foreground"
          >
            匹配类型
          </label>
          <Select
            id={matchTypeSelectId}
            value={matchType}
            onChange={(e) =>
              updateRule(index, {
                match_type: e.currentTarget.value as ModelPriceAliasMatchType,
              })
            }
            disabled={saving}
          >
            {MATCH_TYPE_ITEMS.map((it) => (
              <option key={it.key} value={it.key}>
                {it.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="lg:col-span-4">
          <label
            htmlFor={patternInputId}
            className="mb-1 block text-[11px] font-medium text-muted-foreground"
          >
            Pattern
          </label>
          <Input
            id={patternInputId}
            mono
            value={rule?.pattern ?? ""}
            onChange={(e) => updateRule(index, { pattern: e.currentTarget.value })}
            placeholder={
              matchType === "exact"
                ? "例如：gemini-3-flash"
                : matchType === "wildcard"
                  ? "例如：gemini-3-*-preview"
                  : "例如：claude-opus-4-5"
            }
            disabled={saving}
          />
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {matchType === "wildcard"
              ? "wildcard：仅支持单个 *"
              : matchType === "prefix"
                ? "prefix：以 pattern 开头即命中"
                : "exact：完全相等才命中"}
          </p>
        </div>

        <div className="lg:col-span-4">
          <label
            htmlFor={targetModelInputId}
            className="mb-1 block text-[11px] font-medium text-muted-foreground"
          >
            目标模型
          </label>
          <Input
            id={targetModelInputId}
            mono
            list={modelsDatalistId(cliKey)}
            value={rule?.target_model ?? ""}
            onChange={(e) => updateRule(index, { target_model: e.currentTarget.value })}
            placeholder="输入或从建议中选择…"
            disabled={saving}
          />
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            下拉列表选择具体模型
          </p>
        </div>
      </div>
    </div>
  );
}

function ModelPriceAliasesRuleList({
  rules,
  fieldIdPrefix,
  saving,
  updateRule,
  deleteRule,
}: {
  rules: RuleRow[];
  fieldIdPrefix: string;
  saving: boolean;
  updateRule: (index: number, patch: Partial<ModelPriceAliasRule>) => void;
  deleteRule: (index: number) => void;
}) {
  return (
    <div className="divide-y divide-line-subtle border-b border-line-subtle">
      {rules.map((rule, idx) => (
        <ModelPriceAliasRuleCard
          key={rule.id}
          rule={rule}
          index={idx}
          fieldIdPrefix={fieldIdPrefix}
          saving={saving}
          updateRule={updateRule}
          deleteRule={deleteRule}
        />
      ))}
    </div>
  );
}

function ModelPriceAliasesActions({
  loading,
  saving,
  blocked,
  onCancel,
  save,
}: {
  loading: boolean;
  saving: boolean;
  blocked: boolean;
  onCancel: () => void;
  save: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2 pt-1">
      <Button variant="secondary" onClick={onCancel} disabled={saving}>
        取消
      </Button>
      <Button variant="primary" onClick={save} disabled={loading || saving || blocked}>
        {saving ? (
          <span className="flex items-center gap-2">
            <Spinner size="sm" />
            保存中…
          </span>
        ) : (
          "保存"
        )}
      </Button>
    </div>
  );
}

export function ModelPriceAliasesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const fieldIdPrefix = useId();
  const [aliasesState, setAliasesState] = useState<AliasesDraftState>(() => ({
    querySource: null,
    draft: normalizeAliases(EMPTY_ALIASES),
  }));

  const aliasesQuery = useModelPriceAliasesQuery({ enabled: open });
  const claudeModelsQuery = useModelPricesListQuery("claude", { enabled: open });
  const codexModelsQuery = useModelPricesListQuery("codex", { enabled: open });
  const geminiModelsQuery = useModelPricesListQuery("gemini", { enabled: open });
  const grokModelsQuery = useModelPricesListQuery("grok", { enabled: open });
  const aliasesSetMutation = useModelPriceAliasesSetMutation();

  const saving = aliasesSetMutation.isPending;
  const aliasesErrorText = aliasesQuery.isError ? formatUnknownError(aliasesQuery.error) : null;
  const aliasesBlocked = aliasesErrorText !== null;
  const loading =
    aliasesQuery.isFetching ||
    claudeModelsQuery.isFetching ||
    codexModelsQuery.isFetching ||
    geminiModelsQuery.isFetching ||
    grokModelsQuery.isFetching;

  const modelsByCli = useMemo(
    () => ({
      claude: (claudeModelsQuery.data ?? []).map((row) => row.model),
      codex: (codexModelsQuery.data ?? []).map((row) => row.model),
      gemini: (geminiModelsQuery.data ?? []).map((row) => row.model),
      grok: (grokModelsQuery.data ?? []).map((row) => row.model),
    }),
    [claudeModelsQuery.data, codexModelsQuery.data, geminiModelsQuery.data, grokModelsQuery.data]
  );

  const modelCountsByCli = useMemo(
    () => ({
      claude: modelsByCli.claude.length,
      codex: modelsByCli.codex.length,
      gemini: modelsByCli.gemini.length,
      grok: modelsByCli.grok.length,
    }),
    [modelsByCli]
  );

  const refresh = useCallback(async () => {
    await Promise.all([
      aliasesQuery.refetch(),
      claudeModelsQuery.refetch(),
      codexModelsQuery.refetch(),
      geminiModelsQuery.refetch(),
      grokModelsQuery.refetch(),
    ]);
  }, [aliasesQuery, claudeModelsQuery, codexModelsQuery, geminiModelsQuery, grokModelsQuery]);

  const sourceAliases = open && !aliasesBlocked ? (aliasesQuery.data ?? null) : null;
  let effectiveAliasesState = aliasesState;
  if (sourceAliases && aliasesState.querySource !== sourceAliases) {
    effectiveAliasesState = {
      querySource: sourceAliases,
      draft: normalizeAliases(sourceAliases),
    };
    setAliasesState(effectiveAliasesState);
  }
  const aliases = effectiveAliasesState.draft;
  const setAliases = useCallback((update: SetStateAction<AliasesDraft>) => {
    setAliasesState((prev) => ({
      ...prev,
      draft: typeof update === "function" ? update(prev.draft) : update,
    }));
  }, []);

  const enabledRuleCount = useMemo(() => {
    return (aliases.rules ?? []).filter((r) => r?.enabled).length;
  }, [aliases.rules]);

  function updateRule(index: number, patch: Partial<ModelPriceAliasRule>) {
    setAliases((prev) => {
      const rules = (prev.rules ?? []).slice();
      const cur = rules[index] ?? ruleRow();
      rules[index] = { ...cur, ...patch };
      return { ...prev, rules };
    });
  }

  function deleteRule(index: number) {
    setAliases((prev) => {
      const rules = (prev.rules ?? []).slice();
      rules.splice(index, 1);
      return { ...prev, rules };
    });
  }

  async function save() {
    if (saving || aliasesBlocked) return;
    try {
      const saved = await aliasesSetMutation.mutateAsync(serializeAliases(aliases));
      if (!saved) {
        return;
      }
      setAliasesState({
        querySource: sourceAliases,
        draft: normalizeAliases(saved),
      });
      toast("已保存定价匹配规则");
      onOpenChange(false);
    } catch (err) {
      toast("保存失败：请检查规则内容（例如 wildcard 只能包含一个 *）");
      console.error("[ModelPriceAliasesDialog] save error", err);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return;
        onOpenChange(next);
      }}
      title="定价匹配"
      description="用于解决 requested_model 与已同步 model_prices 名称不一致导致的 cost 缺失。仅在精确查价失败时触发。"
      className="max-w-4xl"
    >
      <div className="space-y-4">
        <ModelPriceAliasesToolbar
          enabledRuleCount={enabledRuleCount}
          modelCountsByCli={modelCountsByCli}
          loading={loading}
          saving={saving}
          blocked={aliasesBlocked}
          addRule={() => setAliases((prev) => ({ ...prev, rules: [...prev.rules, ruleRow()] }))}
          refresh={refresh}
        />

        <ModelPriceAliasesDatalists modelsByCli={modelsByCli} />

        {aliasesErrorText ? (
          <QueryErrorCard
            errorText={aliasesErrorText}
            loading={aliasesQuery.isFetching}
            onRetry={() => void aliasesQuery.refetch()}
            message="定价匹配规则加载失败，重试成功后才能编辑或保存。"
          />
        ) : loading ? (
          <ModelPriceAliasesLoadingState />
        ) : aliases.rules.length === 0 ? (
          <ModelPriceAliasesEmptyState />
        ) : (
          <ModelPriceAliasesRuleList
            rules={aliases.rules}
            fieldIdPrefix={fieldIdPrefix}
            saving={saving}
            updateRule={updateRule}
            deleteRule={deleteRule}
          />
        )}

        <ModelPriceAliasesActions
          loading={loading}
          saving={saving}
          blocked={aliasesBlocked}
          onCancel={() => onOpenChange(false)}
          save={save}
        />
      </div>
    </Dialog>
  );
}
