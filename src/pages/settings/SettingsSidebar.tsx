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
      <div className="min-w-0 divide-y divide-line-subtle pb-6">
        <SettingsDataManagementCard {...sidebar.dataManagementCardProps} />

        <SettingsDataSyncCard {...sidebar.dataSyncCardProps} />

        <SettingsAboutCard {...sidebar.aboutCardProps} />
      </div>

      <SettingsDialogs {...sidebar.dialogsProps} />
    </>
  );
}
