//! Usage: Tauri IPC command modules.
//!
//! This layer is the stable interface called by the frontend via `invoke()`.
//! Command names / args / return JSON shapes are considered a frozen contract.

pub(crate) mod app;
pub(crate) mod config_migrate;
pub(crate) mod data_management;
pub(crate) mod desktop;
pub(crate) mod diagnostics;
pub(crate) mod gateway;
pub(crate) mod iq_test;
pub(crate) mod limit;
pub(crate) mod model_prices;
pub(crate) mod notice;
pub(crate) mod observer;
pub(crate) mod provider_availability;
pub(crate) mod provider_limit_usage;
pub(crate) mod providers;
pub(crate) mod proxy_presets;
pub(crate) mod registry;
pub(crate) mod request_logs;
pub(crate) mod settings;
pub(crate) mod sort_modes;
pub(crate) mod tray_provider_mini;
pub(crate) mod usage;

pub(crate) use app::*;
pub(crate) use config_migrate::*;
pub(crate) use data_management::*;
pub(crate) use desktop::*;
pub(crate) use diagnostics::*;
pub(crate) use gateway::*;
pub(crate) use iq_test::*;
pub(crate) use model_prices::*;
pub(crate) use notice::*;
pub(crate) use observer::*;
pub(crate) use provider_availability::*;
pub(crate) use provider_limit_usage::*;
pub(crate) use providers::*;
pub(crate) use proxy_presets::*;
pub(crate) use request_logs::*;
pub(crate) use settings::*;
pub(crate) use sort_modes::*;
pub(crate) use tray_provider_mini::*;
pub(crate) use usage::*;
