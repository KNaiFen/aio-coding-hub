import { useId } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "../../ui/Button";
import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import {
  MAX_CUSTOM_HEADERS,
  validateCustomHeaders,
  type CustomHeaderRow,
} from "./providerCustomHeaders";

export function CustomHeadersField({
  rows,
  disabled,
  onChange,
}: {
  rows: CustomHeaderRow[];
  disabled: boolean;
  onChange: (rows: CustomHeaderRow[]) => void;
}) {
  const id = useId();
  const { rowErrors, countError } = validateCustomHeaders(rows);

  return (
    <FormField label="自定义请求头" hint="随此供应商的上游请求发送" group>
      <div className="space-y-2">
        {rows.map((row, index) => {
          const error = rowErrors[index];
          const errorId = error ? `${id}-${row.id}-error` : undefined;
          return (
            <div key={row.id} className="space-y-1">
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                <Input
                  aria-label={`请求头名称 ${index + 1}`}
                  aria-describedby={errorId}
                  aria-invalid={Boolean(error)}
                  placeholder="X-Tenant"
                  mono
                  value={row.name}
                  disabled={disabled}
                  onChange={(event) => {
                    const name = event.currentTarget.value;
                    onChange(rows.map((item) => (item.id === row.id ? { ...item, name } : item)));
                  }}
                />
                <Input
                  aria-label={`请求头值 ${index + 1}`}
                  aria-describedby={errorId}
                  aria-invalid={Boolean(error)}
                  type="password"
                  autoComplete="off"
                  placeholder="请求头值"
                  value={row.value}
                  disabled={disabled}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    onChange(rows.map((item) => (item.id === row.id ? { ...item, value } : item)));
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`删除请求头 ${index + 1}`}
                  title="删除请求头"
                  disabled={disabled}
                  onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
              {error ? (
                <p id={errorId} className="text-xs text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
          );
        })}
        {countError ? <p className="text-xs text-destructive">{countError}</p> : null}
        <Button
          size="sm"
          disabled={disabled || rows.length >= MAX_CUSTOM_HEADERS}
          onClick={() =>
            onChange([...rows, { id: (rows[rows.length - 1]?.id ?? 0) + 1, name: "", value: "" }])
          }
        >
          添加请求头
        </Button>
      </div>
    </FormField>
  );
}
