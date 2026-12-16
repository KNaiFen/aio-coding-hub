// Usage: 表格行内 Token 细分展示组件。

import { formatInteger } from "../../utils/formatters";

export function TokenBreakdown({
  totalTokens,
  inputTokens,
  outputTokens,
  totalTokensWithCache,
}: {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalTokensWithCache?: number;
}) {
  return (
    <div className="space-y-0.5">
      <div className="font-medium text-foreground">{formatInteger(totalTokens)}</div>
      <div className="flex flex-wrap justify-end gap-x-1.5 text-[10.5px] leading-4 text-muted-foreground">
        <span>
          输入 <span className="text-secondary-foreground">{formatInteger(inputTokens)}</span>
        </span>
        <span aria-hidden="true" className="text-line-strong">
          ·
        </span>
        <span>
          输出 <span className="text-secondary-foreground">{formatInteger(outputTokens)}</span>
        </span>
      </div>
      {totalTokensWithCache != null && Number.isFinite(totalTokensWithCache) ? (
        <div className="text-[10.5px] leading-4 text-muted-foreground">
          含缓存{" "}
          <span className="text-secondary-foreground">{formatInteger(totalTokensWithCache)}</span>
        </div>
      ) : null}
    </div>
  );
}
