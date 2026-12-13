import type { RequestLogDetail } from "../../services/gateway/requestLogs";
import { DisclosureSection } from "./DisclosureSection";

export type RequestLogDetailRawTabProps = {
  selectedLog: RequestLogDetail;
};

export function RequestLogDetailRawTab({ selectedLog }: RequestLogDetailRawTabProps) {
  const errorDetailsJson = tryPrettyPrint(selectedLog.error_details_json);
  const attemptsJson = tryPrettyPrint(selectedLog.attempts_json);
  const usageJson = tryPrettyPrint(selectedLog.usage_json);
  const telemetryJson = tryPrettyPrint(selectedLog.request_telemetry_json);

  const hasAny =
    errorDetailsJson != null || attemptsJson != null || usageJson != null || telemetryJson != null;

  if (!hasAny) {
    return <div className="text-sm text-muted-foreground">无原始数据。</div>;
  }

  return (
    <div className="space-y-3">
      {errorDetailsJson != null ? (
        <DisclosureSection label="error_details_json" defaultOpen>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-xs text-foreground/90">
            {errorDetailsJson}
          </pre>
        </DisclosureSection>
      ) : null}

      {attemptsJson != null ? (
        <DisclosureSection label="attempts_json" defaultOpen={errorDetailsJson == null}>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-xs text-foreground/90">
            {attemptsJson}
          </pre>
        </DisclosureSection>
      ) : null}

      {usageJson != null ? (
        <DisclosureSection label="usage_json">
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-xs text-foreground/90">
            {usageJson}
          </pre>
        </DisclosureSection>
      ) : null}
      {telemetryJson != null ? (
        <DisclosureSection label="request_telemetry_json">
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line-subtle bg-surface-inset p-2.5 font-mono text-xs text-foreground/90">
            {telemetryJson}
          </pre>
        </DisclosureSection>
      ) : null}
    </div>
  );
}

function tryPrettyPrint(json: string | null | undefined): string | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return json;
  }
}
