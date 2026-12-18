import { lazy, Suspense } from "react";
import {
  GatewayTokenDialog,
  useGatewayTokenController,
} from "../components/cli-manager/GatewayTokenDialog";
import { GatewayPolicyGeneralTab } from "../components/cli-manager/tabs/GeneralTab";
import { PageHeader } from "../ui/PageHeader";
import { TabList } from "../ui/TabList";
import {
  GATEWAY_POLICY_TABS,
  useGatewayPolicyPageDataModel,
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
  const gatewayTokenController = useGatewayTokenController(
    model.generalTabProps.availability === "available"
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        title="网关策略"
        actions={
          <div className="flex h-full min-w-0 max-w-full items-center overflow-x-auto scrollbar-none">
            <TabList
              ariaLabel="网关策略视图切换"
              items={GATEWAY_POLICY_TABS}
              value={model.tab}
              onChange={model.setTab}
              variant="underline"
              className="h-full w-max border-b-0"
              buttonClassName="h-full shrink-0 whitespace-nowrap py-0 after:bottom-0"
            />
          </div>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-overlay">
        {model.tab === "general" ? (
          <GatewayPolicyGeneralTab
            {...model.generalTabProps}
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

      <GatewayTokenDialog controller={gatewayTokenController} />
    </div>
  );
}
