import { cn } from "../../utils/cn";

const INTERNAL_SOURCE_LABELS: Record<string, string> = {
  availability_probe: "探测",
  iq_test: "智商",
  iq_judge: "裁判",
  iq_fingerprint: "指纹",
};

export function formatInternalSourceLabel(source: string | null | undefined): string | null {
  if (typeof source !== "string") return null;
  const normalized = source.trim();
  if (!normalized) return null;
  return INTERNAL_SOURCE_LABELS[normalized] ?? "内部";
}

export function InternalSourceBadge({
  source,
  className,
}: {
  source: string | null | undefined;
  className?: string;
}) {
  const label = formatInternalSourceLabel(source);
  if (!label) return null;
  const raw = source?.trim() ?? "";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-[3px] border border-line-subtle bg-surface-inset px-1.5 py-px text-[10.5px] font-medium leading-4 text-muted-foreground",
        className
      )}
      title={`内部来源：${raw}`}
    >
      {label}
    </span>
  );
}
