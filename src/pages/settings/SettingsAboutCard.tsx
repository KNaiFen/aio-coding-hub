import type { AppAboutInfo } from "../../services/app/appAbout";
import { Button } from "../../ui/Button";

type SettingsAboutCardProps = {
  about: AppAboutInfo | null;
  checkingUpdate: boolean;
  checkUpdate: () => Promise<void>;
};

export function SettingsAboutCard({ about, checkingUpdate, checkUpdate }: SettingsAboutCardProps) {
  return (
    <section className="border-b border-line-subtle pb-5">
      <div className="mb-2.5 border-b border-line-subtle pb-2 text-sm font-semibold text-foreground">
        关于应用
      </div>
      {about ? (
        <div className="divide-y divide-line-subtle text-sm text-secondary-foreground">
          <div className="flex items-center justify-between gap-4 py-2 first:pt-0">
            <span className="text-muted-foreground">版本</span>
            <span className="font-mono text-xs tabular-nums text-foreground">
              {about.app_version}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <span className="text-muted-foreground">构建</span>
            <span className="font-mono text-xs text-foreground">{about.profile}</span>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <span className="text-muted-foreground">平台</span>
            <span className="font-mono text-xs text-foreground">
              {about.os}/{about.arch}
            </span>
          </div>
          {about.bundle_type ? (
            <div className="flex items-center justify-between gap-4 py-2">
              <span className="text-muted-foreground">Bundle</span>
              <span className="font-mono text-xs text-foreground">{about.bundle_type}</span>
            </div>
          ) : null}
          {about.run_mode !== "unknown" ? (
            <div className="flex items-center justify-between gap-4 py-2">
              <span className="text-muted-foreground">运行模式</span>
              <span className="font-mono text-xs text-foreground">{about.run_mode}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-4 pt-2">
            <span className="text-muted-foreground">
              {about.run_mode === "portable" ? "获取新版本" : "检查更新"}
            </span>
            <Button
              onClick={() => void checkUpdate()}
              variant="secondary"
              size="sm"
              disabled={checkingUpdate}
            >
              {checkingUpdate ? "检查中…" : about.run_mode === "portable" ? "打开" : "检查"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="text-sm text-muted-foreground">加载中…</div>
      )}
    </section>
  );
}
