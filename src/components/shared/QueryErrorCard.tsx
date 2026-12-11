// Usage: Shared error card for query failures with retry button.

import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";

export function QueryErrorCard({
  errorText,
  loading,
  onRetry,
  message = "用量刷新失败，请重试；必要时查看 Console 日志。",
}: {
  errorText: string | null;
  loading: boolean;
  onRetry: () => void;
  message?: string;
}) {
  if (!errorText) return null;

  return (
    <Card
      padding="sm"
      className="shrink-0 border-rose-500/25 bg-rose-500/10 dark:border-rose-500/30 dark:bg-rose-500/10"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-sm font-semibold text-rose-800 dark:text-rose-300">加载失败</div>
          <div className="mt-0.5 text-xs leading-relaxed text-rose-700/90 dark:text-rose-200/90">
            {message}
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={onRetry} disabled={loading}>
          重试
        </Button>
      </div>
      <div className="mt-2.5 rounded-lg border border-rose-500/20 bg-surface-panel p-2.5 font-mono text-xs text-foreground">
        {errorText}
      </div>
    </Card>
  );
}
