// Usage: 表格行内缓存细分展示组件。

import { formatInteger, formatPercent } from "../../utils/formatters";
import { computeCacheHitRate } from "../../utils/cacheRateMetrics";

export function CacheBreakdown({
  inputTokens,
  cacheCreationInputTokens,
  cacheReadInputTokens,
}: {
  inputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}) {
  const hitRate = computeCacheHitRate(inputTokens, cacheCreationInputTokens, cacheReadInputTokens);

  return (
    <div className="space-y-0.5">
      <div className="font-medium text-foreground">{formatPercent(hitRate, 2)}</div>
      <div className="flex flex-wrap justify-end gap-x-1.5 text-[10.5px] leading-4 text-muted-foreground">
        <span>
          读 <span className="text-secondary-foreground">{formatInteger(cacheReadInputTokens)}</span>
        </span>
        <span aria-hidden="true" className="text-line-strong">
          ·
        </span>
        <span>
          写{" "}
          <span className="text-secondary-foreground">{formatInteger(cacheCreationInputTokens)}</span>
        </span>
      </div>
    </div>
  );
}
