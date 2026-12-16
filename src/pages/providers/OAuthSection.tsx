import { FormField } from "../../ui/FormField";
import { Input } from "../../ui/Input";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { Switch } from "../../ui/Switch";
import { formatUnixSeconds } from "../../utils/formatters";
import type { UseProviderEditorFormReturn } from "./useProviderEditorForm";

export function OAuthSection(props: { form: UseProviderEditorFormReturn }) {
  const {
    register,
    setValue,
    oauthMinRemainingPercent,
    oauthUseCredits,
    saving,
    cliKey,
    oauthStatus,
    oauthLoading,
    oauthDeviceFlow,
    oauthDevicePolling,
    oauthDeviceError,
    handleOAuthLogin,
    handleOAuthDeviceLogin,
    handleOAuthRefresh,
    handleOAuthDisconnect,
  } = props.form;

  return (
    <>
      <FormField label="名称">
        {(id) => <Input id={id} placeholder="default" {...register("name")} />}
      </FormField>

      <FormField label="OAuth 连接" group>
        <div className="border-y border-line-subtle bg-surface-inset/35 px-3 py-3">
          {oauthLoading && !oauthDeviceFlow ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" />
              <span>处理中...</span>
            </div>
          ) : oauthStatus?.connected ? (
            <div className="space-y-2">
              {oauthStatus.email && (
                <p className="text-sm text-foreground">
                  <span className="font-medium text-muted-foreground">账号：</span>
                  <span className="font-mono">{oauthStatus.email}</span>
                </p>
              )}
              {oauthStatus.expires_at && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium">到期：</span>
                  <span className="font-mono tabular-nums">
                    {formatUnixSeconds(oauthStatus.expires_at)}
                  </span>
                </p>
              )}
              <div className="flex items-center gap-2">
                <Button
                  onClick={handleOAuthRefresh}
                  variant="secondary"
                  disabled={saving || oauthLoading}
                >
                  刷新 Token
                </Button>
                <Button
                  onClick={handleOAuthDisconnect}
                  variant="secondary"
                  disabled={saving || oauthLoading}
                >
                  断开连接
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">未连接 OAuth</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={handleOAuthLogin}
                  variant="primary"
                  disabled={saving || oauthLoading}
                >
                  OAuth 登录
                </Button>
                {cliKey === "codex" || cliKey === "grok" ? (
                  <Button
                    onClick={handleOAuthDeviceLogin}
                    variant="secondary"
                    disabled={saving || (oauthLoading && !oauthDevicePolling)}
                  >
                    设备码登录
                  </Button>
                ) : null}
              </div>
              {cliKey === "codex" || cliKey === "grok" ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  若当前环境下 localhost
                  回调不稳定，可改用设备码登录，在浏览器中输入验证码完成授权。
                </p>
              ) : null}
              {oauthDeviceFlow ? (
                <div className="border-l-2 border-primary bg-surface-panel/70 px-3 py-2.5 text-sm text-foreground">
                  <p>
                    <span className="font-medium">验证码：</span>
                    <code className="ml-2 rounded border border-line-subtle bg-surface-inset px-2 py-0.5 font-mono">
                      {oauthDeviceFlow.user_code}
                    </code>
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    请在浏览器中打开 {oauthDeviceFlow.verification_uri}
                    ，输入上面的验证码后返回本窗口等待完成。
                  </p>
                  {oauthDevicePolling ? (
                    <p className="mt-2 text-xs text-muted-foreground">等待授权中...</p>
                  ) : null}
                  {oauthDeviceError ? (
                    <p className="mt-2 text-xs text-destructive">{oauthDeviceError}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </FormField>

      {cliKey === "codex" || cliKey === "claude" || cliKey === "gemini" ? (
        <FormField label="额度感知路由" group>
          <div className="space-y-3 border-y border-line-subtle bg-surface-inset/35 px-3 py-3">
            <FormField
              label="最低剩余额度阈值（%）"
              hint="当 5h 或周窗口已知剩余额度低于该阈值时自动切换下一供应商；缺失快照或无百分比时不按阈值切换。"
            >
              {(id, hintId) => (
                <Input
                  id={id}
                  aria-describedby={hintId}
                  inputMode="decimal"
                  placeholder="留空则仅在耗尽时切换"
                  value={oauthMinRemainingPercent}
                  onChange={(event) =>
                    setValue("oauth_min_remaining_percent", event.target.value, {
                      shouldDirty: true,
                    })
                  }
                />
              )}
            </FormField>
            {cliKey === "codex" ? (
              <FormField
                label="套餐耗尽时允许使用 Credits 路由"
                hint="本地路由策略：仅当套餐额度耗尽且确认账号存在可用 Credits 时，允许继续通过该账号路由；关闭仅影响本地切换策略，不代表可阻止上游扣费。"
              >
                {(id, hintId) => (
                  <Switch
                    id={id}
                    aria-describedby={hintId}
                    checked={oauthUseCredits}
                    onCheckedChange={(checked) =>
                      setValue("oauth_use_credits", checked, { shouldDirty: true })
                    }
                  />
                )}
              </FormField>
            ) : null}
          </div>
        </FormField>
      ) : null}

      <FormField label="价格倍率">
        {(id) => (
          <Input
            id={id}
            type="number"
            min="0.0001"
            step="0.01"
            placeholder="1.0"
            {...register("cost_multiplier")}
          />
        )}
      </FormField>
    </>
  );
}
