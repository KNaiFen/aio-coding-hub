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

  const sections = [
    { label: "error_details_json", value: errorDetailsJson, defaultOpen: true },
    { label: "attempts_json", value: attemptsJson, defaultOpen: errorDetailsJson == null },
    { label: "usage_json", value: usageJson, defaultOpen: false },
    { label: "request_telemetry_json", value: telemetryJson, defaultOpen: false },
  ].filter((section): section is { label: string; value: string; defaultOpen: boolean } =>
    section.value != null
  );

  if (sections.length === 0) {
    return <div className="text-sm text-muted-foreground">无原始数据。</div>;
  }

  return (
    <div className="space-y-2.5">
      {sections.map((section) => (
        <DisclosureSection
          key={section.label}
          label={section.label}
          defaultOpen={section.defaultOpen}
        >
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded border border-line-subtle bg-surface-inset p-2.5 font-mono text-xs text-foreground/90">
            {section.value}
          </pre>
        </DisclosureSection>
      ))}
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
