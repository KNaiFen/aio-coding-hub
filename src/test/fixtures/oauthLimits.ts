import type { OAuthLimitsResult } from "../../services/providers/providers";

export const EMPTY_OAUTH_LIMITS_FIXTURE: OAuthLimitsResult = {
  limit_short_label: null,
  limit_5h_text: null,
  limit_weekly_text: null,
  limit_5h_remaining_percent: null,
  limit_weekly_remaining_percent: null,
  limit_5h_reset_at: null,
  limit_weekly_reset_at: null,
  limit_5h_duration_seconds: null,
  limit_weekly_duration_seconds: null,
  reset_credit_available_count: null,
  credits: null,
  usage_limit_reached: false,
  hard_unavailable: false,
  quota_recheck_at: null,
  checked_at: 0,
  quota_estimates: { short: null, weekly: null },
};
