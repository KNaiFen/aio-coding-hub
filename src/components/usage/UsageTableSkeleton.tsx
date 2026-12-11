// Usage: 用量表格加载态骨架屏。

import { TABLE_COLUMNS } from "./UsageTableColumns";

const SKELETON_ROWS = 5;

const TH_CLASS =
  "border-b border-line-subtle bg-surface-inset/75 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur-sm";

export function UsageTableSkeleton() {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr>
            {TABLE_COLUMNS.map((col) => (
              <th
                key={col.key}
                className={`${TH_CLASS} ${col.align === "right" ? "text-right" : "text-left"}`}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="animate-pulse divide-y divide-line-subtle">
          {Array.from({ length: SKELETON_ROWS }).map((_, idx) => (
            <tr key={idx} className="align-top">
              {TABLE_COLUMNS.map((col) => (
                <td key={col.key} className="px-3 py-3">
                  <div
                    className={`h-3 ${col.width} rounded-md bg-surface-muted ${
                      col.align === "right" ? "ml-auto" : ""
                    }`}
                  />
                  {col.key === "name" ? (
                    <div className="mt-2 h-3 w-48 rounded-md bg-surface-inset" />
                  ) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
