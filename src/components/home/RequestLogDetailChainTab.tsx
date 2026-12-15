import type { RequestLogDetail } from "../../services/gateway/requestLogs";
import type { ProviderChainAttemptLog } from "../ProviderChainView";
import { cliShortLabel } from "../../constants/clis";
import { ProviderChainView } from "../ProviderChainView";

export type RequestLogDetailChainTabProps = {
  selectedLog: RequestLogDetail;
  attemptLogs: ProviderChainAttemptLog[];
  attemptLogsLoading: boolean;
  isInProgress: boolean;
  finalProviderText: string | null;
};

export function RequestLogDetailChainTab({
  selectedLog,
  attemptLogs,
  attemptLogsLoading,
  isInProgress,
  finalProviderText,
}: RequestLogDetailChainTabProps) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line-subtle pb-2">
        <div className="text-xs font-semibold text-foreground">决策链</div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            {cliShortLabel(selectedLog.cli_key)}
          </span>
          <span aria-hidden="true" className="text-line-strong">
            ·
          </span>
          <span className="font-mono text-foreground">
            {isInProgress ? "当前供应商" : "最终供应商"}：{finalProviderText || "未知"}
          </span>
        </div>
      </div>
      <ProviderChainView
        attemptLogs={attemptLogs}
        attemptLogsLoading={attemptLogsLoading}
        attemptsJson={selectedLog.attempts_json}
      />
    </div>
  );
}
