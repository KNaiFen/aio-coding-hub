import type { UpdateMeta } from "../../hooks/useUpdateMeta";
import { SettingsAboutCard } from "./SettingsAboutCard";
import { SettingsDataManagementCard } from "./SettingsDataManagementCard";
import { SettingsDataSyncCard } from "./SettingsDataSyncCard";
import { SettingsDialogs } from "./SettingsDialogs";
import { useSettingsSidebar } from "./useSettingsSidebar";

export type SettingsSidebarProps = {
  updateMeta: UpdateMeta;
  requestLogRetentionDays?: number | null;
};

export function SettingsSidebar({
  updateMeta,
  requestLogRetentionDays = null,
}: SettingsSidebarProps) {
  const sidebar = useSettingsSidebar(updateMeta, requestLogRetentionDays);

  return (
    <>
      <div className="min-w-0 divide-y divide-line-subtle border-t border-line-subtle pb-8 pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
        <SettingsAboutCard {...sidebar.aboutCardProps} />

        <SettingsDataManagementCard {...sidebar.dataManagementCardProps} />

        <SettingsDataSyncCard {...sidebar.dataSyncCardProps} />
      </div>

      <SettingsDialogs {...sidebar.dialogsProps} />
    </>
  );
}
