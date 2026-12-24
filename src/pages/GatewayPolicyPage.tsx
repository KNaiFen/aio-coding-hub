import { lazy, Suspense, useId, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Link2 } from "lucide-react";
import { GatewayEndpointsDialog } from "../components/cli-manager/GatewayEndpointsDialog";
import {
  GatewayTokenDialog,
  useGatewayTokenController,
} from "../components/cli-manager/GatewayTokenDialog";
import { GatewayPolicyGeneralTab } from "../components/cli-manager/tabs/GeneralTab";
import { useGatewayMeta } from "../hooks/useGatewayMeta";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { cn } from "../utils/cn";
import {
  GATEWAY_POLICY_TAB_GROUPS,
  GATEWAY_POLICY_TABS,
  useGatewayPolicyPageDataModel,
  type GatewayPolicyGeneralSectionKey,
  type GatewayPolicyTabKey,
} from "./gateway-policy/useGatewayPolicyPageDataModel";

const LazyProxyTab = lazy(() =>
  import("../components/cli-manager/tabs/ProxyManagementTab").then((m) => ({
    default: m.GatewayPolicyProxyTab,
  }))
);

const LazyCx2ccTab = lazy(() =>
  import("../components/cli-manager/tabs/Cx2ccTab").then((m) => ({
    default: m.CliManagerCx2ccTab,
  }))
);

export function GatewayPolicyPage() {
  const model = useGatewayPolicyPageDataModel();
  const { gateway } = useGatewayMeta();
  const [endpointsOpen, setEndpointsOpen] = useState(false);
  const idPrefix = useId();
  const gatewayTokenController = useGatewayTokenController(
    model.generalTabProps.availability === "available"
  );

  const appSettings = model.generalTabProps.commonSettings.appSettings;
  const tabCounts: Partial<Record<GatewayPolicyTabKey, number>> = {
    retry: model.generalTabProps.policies.upstreamRetryPolicy.http_rules.length,
    error_rules: appSettings?.upstream_error_response_rules.length ?? 0,
    model_routing: model.generalTabProps.policies.modelRoutingPolicy.rules.length,
  };

  function handleNavKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const total = GATEWAY_POLICY_TABS.length;
    const currentIndex = GATEWAY_POLICY_TABS.findIndex((item) => item.key === model.tab);
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? total - 1
          : event.key === "ArrowDown" || event.key === "ArrowRight"
            ? (currentIndex + 1) % total
            : (currentIndex - 1 + total) % total;
    const next = GATEWAY_POLICY_TABS[nextIndex];
    model.setTab(next.key);
    const nextTab = event.currentTarget.querySelector<HTMLButtonElement>(
      `[data-gateway-tab="${next.key}"]`
    );
    nextTab?.focus();
  }

  const isGeneralSection = model.tab !== "proxy" && model.tab !== "cx2cc";
  const activeTabId = `${idPrefix}-tab-${model.tab}`;
  const activePanelId = `${idPrefix}-panel-${model.tab}`;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader title="网关策略" />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:grid md:grid-cols-[196px_minmax(0,1fr)]">
        <nav
          aria-label="网关策略分类导航"
          className="flex shrink-0 flex-col border-b border-line-subtle bg-surface-inset/50 dark:bg-surface-inset/35 md:min-h-0 md:border-b-0 md:border-r"
        >
          <div
            role="tablist"
            aria-label="网关策略视图切换"
            tabIndex={-1}
            onKeyDown={handleNavKeyDown}
            className="flex flex-nowrap items-center gap-1 overflow-x-auto px-3 py-2 scrollbar-none md:min-h-0 md:flex-1 md:flex-col md:items-stretch md:gap-3 md:overflow-y-auto md:overflow-x-visible md:px-2.5 md:py-3"
          >
            {GATEWAY_POLICY_TAB_GROUPS.map((group) => (
              <div
                key={group.id}
                className="flex shrink-0 items-center gap-1 md:flex-col md:items-stretch md:gap-0.5"
              >
                <div className="hidden px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground/75 md:block">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const active = model.tab === item.key;
                  const count = tabCounts[item.key];
                  return (
                    <button
                      key={item.key}
                      id={`${idPrefix}-tab-${item.key}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-controls={`${idPrefix}-panel-${item.key}`}
                      tabIndex={active ? 0 : -1}
                      data-gateway-tab={item.key}
                      onClick={() => model.setTab(item.key)}
                      className={cn(
                        "flex shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition-colors duration-150 md:w-full",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                        active
                          ? "bg-state-selected font-semibold text-state-selected-foreground"
                          : "font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground"
                      )}
                    >
                      <span className="truncate">{item.label}</span>
                      {count != null && count > 0 ? (
                        <span
                          className={cn(
                            "shrink-0 rounded px-1.5 py-px font-mono text-[10.5px] tabular-nums leading-4",
                            active
                              ? "bg-primary/15 text-state-selected-foreground"
                              : "bg-surface-raised text-muted-foreground"
                          )}
                        >
                          {count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="shrink-0 border-t border-line-subtle px-2.5 py-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 w-full justify-between px-2.5 text-xs"
              onClick={() => setEndpointsOpen(true)}
            >
              <span className="inline-flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span>本地接入端点</span>
              </span>
              {gateway?.running && gateway.port != null ? (
                <span className="font-mono text-[11px] font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                  :{gateway.port}
                </span>
              ) : null}
            </Button>
          </div>
        </nav>

        <div
          role="tabpanel"
          id={activePanelId}
          aria-labelledby={activeTabId}
          className="min-h-0 flex-1 overflow-y-auto scrollbar-overlay"
        >
          {isGeneralSection ? (
            <GatewayPolicyGeneralTab
              {...model.generalTabProps}
              section={model.tab as GatewayPolicyGeneralSectionKey}
              onOpenProxyTab={() => model.setTab("proxy")}
              gatewayToken={{
                onGatewayListenSaved: gatewayTokenController.revealPendingGatewayTokenAfterSave,
                onRotateGatewayToken: gatewayTokenController.rotateGatewayToken,
                gatewayTokenActionPending: gatewayTokenController.tokenActionPending,
              }}
            />
          ) : model.tab === "proxy" ? (
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">加载中…</div>}>
              <LazyProxyTab />
            </Suspense>
          ) : (
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">加载中…</div>}>
              <LazyCx2ccTab {...model.cx2ccTabProps} />
            </Suspense>
          )}
        </div>
      </div>

      <GatewayEndpointsDialog
        open={endpointsOpen}
        onOpenChange={setEndpointsOpen}
        cliPriorityOrder={appSettings?.cli_priority_order}
      />
      <GatewayTokenDialog controller={gatewayTokenController} />
    </div>
  );
}
