//! Usage: Domain modules (business concepts and use-cases).
//!
//! Note: Some modules may still call infra helpers during the migration; Phase 3 focuses on
//! physical structure + stable API boundaries first.

pub(crate) mod cost;
pub(crate) mod cost_stats;
pub(crate) mod iq_test;
pub(crate) mod provider_account_usage;
pub(crate) mod provider_account_usage_script;
pub(crate) mod provider_availability;
pub(crate) mod provider_limit_usage;
pub(crate) mod provider_models;
pub(crate) mod provider_oauth_limits;
pub(crate) mod provider_oauth_quota_estimate;
pub(crate) mod providers;
pub mod proxy_presets;
pub(crate) mod sort_modes;
pub(crate) mod usage;
pub(crate) mod usage_stats;
