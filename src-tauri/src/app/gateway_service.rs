//! Usage: Gateway shell-side orchestration facade extracted from Tauri IPC commands.

mod circuit;
mod lifecycle;
mod port_check;
mod sessions;

pub(crate) use circuit::{circuit_reset_cli, circuit_reset_provider, circuit_status};
pub(crate) use lifecycle::{start, stop};
pub(crate) use port_check::check_port_available;
pub(crate) use sessions::{list_active_sessions, GatewayActiveSessionSummary};
