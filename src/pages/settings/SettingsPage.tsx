// Usage: App settings and gateway controls. Backend commands: `settings_*`, `gateway_*`, `model_prices_*`, `usage_*`, `app_data_*`.

import { useGatewayMeta } from "../../hooks/useGatewayMeta";
import { useUpdateMeta } from "../../hooks/useUpdateMeta";
import { PageHeader } from "../../ui/PageHeader";
import { SettingsMainColumn } from "./SettingsMainColumn";
import { SettingsSidebar } from "./SettingsSidebar";
import { useSettingsPersistence } from "./useSettingsPersistence";
import { useSystemNotification } from "./useSystemNotification";

export function SettingsPage() {
  const { gateway, gatewayAvailable } = useGatewayMeta();
  const updateMeta = useUpdateMeta();
  const about = updateMeta.about;

  const persistence = useSettingsPersistence({ gateway, about });
  const notice = useSystemNotification();

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader title="设置" />
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-overlay">
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 py-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_380px]">
          <SettingsMainColumn
            gateway={gateway}
            gatewayAvailable={gatewayAvailable}
            settingsReady={persistence.settingsReady}
            settingsReadErrorMessage={persistence.settingsReadErrorMessage}
            settingsWriteBlocked={persistence.settingsWriteBlocked}
            settingsSaving={persistence.settingsSaving}
            port={persistence.port}
            setPort={persistence.setPort}
            showHomeUsage={persistence.showHomeUsage}
            setShowHomeUsage={persistence.setShowHomeUsage}
            homeUsagePeriod={persistence.homeUsagePeriod}
            setHomeUsagePeriod={persistence.setHomeUsagePeriod}
            cliPriorityOrder={persistence.cliPriorityOrder}
            setCliPriorityOrder={persistence.setCliPriorityOrder}
            commitNumberField={persistence.commitNumberField}
            autoStart={persistence.autoStart}
            setAutoStart={persistence.setAutoStart}
            startMinimized={persistence.startMinimized}
            setStartMinimized={persistence.setStartMinimized}
            trayEnabled={persistence.trayEnabled}
            setTrayEnabled={persistence.setTrayEnabled}
            logRetentionDays={persistence.logRetentionDays}
            setLogRetentionDays={persistence.setLogRetentionDays}
            requestLogRetentionDays={persistence.requestLogRetentionDays}
            setRequestLogRetentionDays={persistence.setRequestLogRetentionDays}
            providerAvailabilityHours={persistence.providerAvailabilityHours}
            setProviderAvailabilityHours={persistence.setProviderAvailabilityHours}
            enableDebugLog={persistence.enableDebugLog}
            setEnableDebugLog={persistence.setEnableDebugLog}
            requestPersist={persistence.requestPersist}
            noticePermissionStatus={notice.noticePermissionStatus}
            requestingNoticePermission={notice.requestingNoticePermission}
            sendingNoticeTest={notice.sendingNoticeTest}
            requestSystemNotificationPermission={notice.requestSystemNotificationPermission}
            sendSystemNotificationTest={notice.sendSystemNotificationTest}
          />

          <SettingsSidebar
            updateMeta={updateMeta}
            requestLogRetentionDays={
              persistence.settingsReady ? persistence.requestLogRetentionDays : null
            }
          />
        </div>
      </div>
    </div>
  );
}
