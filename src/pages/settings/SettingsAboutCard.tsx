import type { AppAboutInfo } from "../../services/app/appAbout";
import { Button } from "../../ui/Button";

type SettingsAboutCardProps = {
  about: AppAboutInfo | null;
  checkingUpdate: boolean;
  checkUpdate: () => Promise<void>;
};

export function SettingsAboutCard({ about, checkingUpdate, checkUpdate }: SettingsAboutCardProps) {
  return (
    <section className="px-5 py-3.5">
      <div className="flex items-center justify-between gap-2 pb-1.5">
        <h2 className="text-[13.5px] font-semibold tracking-[-0.015em] text-foreground">
          关于应用
        </h2>
        {about ? (
          <div className="flex items-center gap-2.5">
            <span className="text-xs text-muted-foreground">
              {about.run_mode === "portable" ? "获取新版本" : "检查更新"}
            </span>
            <Button
              onClick={() => void checkUpdate()}
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              disabled={checkingUpdate}
            >
              {checkingUpdate ? "检查中…" : about.run_mode === "portable" ? "打开" : "检查"}
            </Button>
          </div>
        ) : null}
      </div>
      {about ? (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 pt-1.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">版本</dt>
            <dd className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
              {about.app_version}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">构建</dt>
            <dd className="mt-0.5 font-mono text-xs text-foreground">{about.profile}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">平台</dt>
            <dd className="mt-0.5 font-mono text-xs text-foreground">
              {about.os}/{about.arch}
            </dd>
          </div>
          {about.bundle_type ? (
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Bundle</dt>
              <dd className="mt-0.5 font-mono text-xs text-foreground">{about.bundle_type}</dd>
            </div>
          ) : null}
          {about.run_mode !== "unknown" ? (
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">运行模式</dt>
              <dd className="mt-0.5 font-mono text-xs text-foreground">{about.run_mode}</dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <div className="pt-1.5 text-xs text-muted-foreground">
          加载中…
        </div>
      )}
    </section>
  );
}
