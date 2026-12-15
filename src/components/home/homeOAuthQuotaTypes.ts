import {
  hasInsufficientOAuthQuota,
  type CliKey,
  type OAuthLimitsResult,
} from "../../services/providers/providers";

export type HomeOAuthQuotaRowState = "idle" | "loading" | "success" | "error";

export type HomeOAuthQuotaRow = {
  providerId: number;
  cliKey: CliKey;
  providerName: string;
  enabled: boolean;
  state: HomeOAuthQuotaRowState;
  limits: OAuthLimitsResult | null;
  error: string | null;
  oauthMinRemainingPercent?: number | null;
  oauthUseCredits?: boolean;
  resetting?: boolean;
  resetError?: string | null;
};

export function hasHomeOAuthQuotaText({
  cliKey,
  limits,
  oauthUseCredits,
}: HomeOAuthQuotaRow): boolean {
  const credits = cliKey === "codex" ? limits?.credits : null;
  return Boolean(
    limits?.limit_5h_text ||
      limits?.limit_weekly_text ||
      [limits?.quota_estimates?.short, limits?.quota_estimates?.weekly].some(
        (estimate) =>
          estimate && estimate.status !== "sampling" && estimate.remaining_percent != null
      ) ||
      (credits &&
        (credits.has_credits || credits.unlimited || credits.balance != null || oauthUseCredits))
  );
}

export function hasInsufficientHomeOAuthQuota(row: HomeOAuthQuotaRow, nowUnix: number): boolean {
  return hasInsufficientOAuthQuota(row.limits, {
    minRemainingPercent: row.oauthMinRemainingPercent ?? null,
    useCredits: row.oauthUseCredits ?? false,
    nowUnix,
  });
}
