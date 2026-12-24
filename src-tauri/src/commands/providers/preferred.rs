//! Usage: Read-only preferred-provider overview for the desktop title bar.
//!
//! Computes the true active/preferred provider per CLI using the same active
//! sort-mode ordering, spend limits, OAuth quota snapshots, IQ quarantine, and
//! circuit-breaker gates as gateway routing without making any remote requests.

use crate::app_state::{ensure_db_ready, DbInitState};
use crate::shared::time::now_unix_seconds;
use crate::{
    blocking, gateway_runtime_access, provider_limit_usage, providers, settings, sort_modes,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

const OVERVIEW_CLI_KEYS: [&str; 3] = ["claude", "codex", "gemini"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PreferredProviderState {
    Active,
    Preferred,
    AllLimited,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreferredProviderCliEntry {
    pub cli_key: String,
    pub route_name: String,
    pub state: PreferredProviderState,
    pub provider_id: Option<i64>,
    pub provider_name: Option<String>,
    pub limited_reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProvidersPreferredOverview {
    pub primary_cli_key: Option<String>,
    pub entries: Vec<PreferredProviderCliEntry>,
}

struct CandidateInfo {
    id: i64,
    name: String,
}

struct EligibilityGates<'a> {
    spend_limited: &'a HashSet<i64>,
    oauth_limited: &'a HashSet<i64>,
    iq_quarantined: &'a HashSet<i64>,
    circuit_status: &'a HashMap<i64, crate::gateway::GatewayProviderCircuitStatus>,
    now_unix: i64,
}

fn bounded_text(value: &str, max_chars: usize) -> String {
    value.trim().chars().take(max_chars).collect()
}

fn candidate_limit_reason(provider_id: i64, gates: &EligibilityGates<'_>) -> Option<&'static str> {
    if gates.spend_limited.contains(&provider_id) {
        return Some("消费限额");
    }
    if gates.oauth_limited.contains(&provider_id) {
        return Some("OAuth 限额");
    }
    if gates.iq_quarantined.contains(&provider_id) {
        return Some("智商熔断");
    }
    if let Some(status) = gates.circuit_status.get(&provider_id) {
        if status
            .cooldown_until
            .is_some_and(|until| until > gates.now_unix)
        {
            return Some("冷却中");
        }
        if status.state == "OPEN" {
            return Some("熔断中");
        }
    }
    None
}

fn resolve_cli_entry(
    cli_key: &str,
    route_name: String,
    active_match: Option<(i64, String)>,
    candidates: &[CandidateInfo],
    gates: &EligibilityGates<'_>,
) -> PreferredProviderCliEntry {
    if let Some((provider_id, provider_name)) = active_match {
        return PreferredProviderCliEntry {
            cli_key: cli_key.to_string(),
            route_name,
            state: PreferredProviderState::Active,
            provider_id: Some(provider_id),
            provider_name: Some(bounded_text(&provider_name, 128)),
            limited_reason: None,
        };
    }

    let mut first_reason: Option<&'static str> = None;
    for candidate in candidates {
        match candidate_limit_reason(candidate.id, gates) {
            None => {
                return PreferredProviderCliEntry {
                    cli_key: cli_key.to_string(),
                    route_name,
                    state: PreferredProviderState::Preferred,
                    provider_id: Some(candidate.id),
                    provider_name: Some(bounded_text(&candidate.name, 128)),
                    limited_reason: None,
                };
            }
            Some(reason) => {
                if first_reason.is_none() {
                    first_reason = Some(reason);
                }
            }
        }
    }

    if !candidates.is_empty() {
        return PreferredProviderCliEntry {
            cli_key: cli_key.to_string(),
            route_name,
            state: PreferredProviderState::AllLimited,
            provider_id: candidates.first().map(|item| item.id),
            provider_name: None,
            limited_reason: first_reason.map(str::to_string),
        };
    }

    PreferredProviderCliEntry {
        cli_key: cli_key.to_string(),
        route_name,
        state: PreferredProviderState::None,
        provider_id: None,
        provider_name: None,
        limited_reason: None,
    }
}

fn choose_primary_cli_key(
    entries: &[PreferredProviderCliEntry],
    active_started_at_by_cli: &HashMap<String, i64>,
    session_expires_by_cli: &HashMap<String, i64>,
    priority_order: &[String],
) -> Option<String> {
    // 1. Most recently started in-flight non-internal request.
    if let Some(cli) = entries
        .iter()
        .filter(|entry| entry.state == PreferredProviderState::Active)
        .max_by_key(|entry| {
            active_started_at_by_cli
                .get(&entry.cli_key)
                .copied()
                .unwrap_or(0)
        })
        .map(|entry| entry.cli_key.clone())
    {
        return Some(cli);
    }

    // 2. Most recently active gateway session whose CLI has an available preferred provider.
    if let Some(cli) = entries
        .iter()
        .filter(|entry| {
            entry.state == PreferredProviderState::Preferred
                && session_expires_by_cli.contains_key(&entry.cli_key)
        })
        .max_by_key(|entry| {
            session_expires_by_cli
                .get(&entry.cli_key)
                .copied()
                .unwrap_or(0)
        })
        .map(|entry| entry.cli_key.clone())
    {
        return Some(cli);
    }

    // 3. First CLI in configured priority order (then fallback order) with a preferred provider.
    let mut ordered = Vec::new();
    for cli in priority_order {
        if OVERVIEW_CLI_KEYS.contains(&cli.as_str()) && !ordered.iter().any(|item| item == cli) {
            ordered.push(cli.clone());
        }
    }
    for cli in OVERVIEW_CLI_KEYS {
        if !ordered.iter().any(|item| item == cli) {
            ordered.push(cli.to_string());
        }
    }

    for cli in &ordered {
        if entries
            .iter()
            .any(|entry| &entry.cli_key == cli && entry.state == PreferredProviderState::Preferred)
        {
            return Some(cli.clone());
        }
    }

    // 4. First CLI where candidates exist but are all limited.
    for cli in &ordered {
        if entries
            .iter()
            .any(|entry| &entry.cli_key == cli && entry.state == PreferredProviderState::AllLimited)
        {
            return Some(cli.clone());
        }
    }

    None
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn providers_preferred_overview_get(
    app: tauri::AppHandle,
    db_state: tauri::State<'_, DbInitState>,
) -> Result<ProvidersPreferredOverview, String> {
    let db = ensure_db_ready(app.clone(), db_state.inner())
        .await
        .map_err(String::from)?;
    let now_unix = now_unix_seconds();
    let app_settings = settings::read(&app).unwrap_or_default();
    let active_requests = gateway_runtime_access::app_gateway_active_requests_snapshot(&app);
    let active_sessions = gateway_runtime_access::app_gateway_active_sessions(&app, now_unix, 50);

    let mut active_by_cli: HashMap<String, (i64, String, i64)> = HashMap::new();
    for item in active_requests {
        if item.internal_source.is_some() {
            continue;
        }
        if !OVERVIEW_CLI_KEYS.contains(&item.cli_key.as_str()) {
            continue;
        }
        let Some(attempt) = item.current_attempt else {
            continue;
        };
        let provider_id = attempt.observer_provider_id();
        if provider_id <= 0 {
            continue;
        }
        let replace = active_by_cli
            .get(&item.cli_key)
            .is_none_or(|existing| item.created_at_ms > existing.2);
        if replace {
            active_by_cli.insert(
                item.cli_key,
                (
                    provider_id,
                    attempt.observer_provider_name().to_owned(),
                    item.created_at_ms,
                ),
            );
        }
    }

    let mut session_expires_by_cli: HashMap<String, i64> = HashMap::new();
    for session in active_sessions {
        if !OVERVIEW_CLI_KEYS.contains(&session.cli_key.as_str()) {
            continue;
        }
        let entry = session_expires_by_cli
            .entry(session.cli_key)
            .or_insert(session.expires_at);
        if session.expires_at > *entry {
            *entry = session.expires_at;
        }
    }

    let app_for_circuit = app.clone();
    blocking::run("providers_preferred_overview_get", move || {
        let mode_names: HashMap<i64, String> = sort_modes::list_modes(&db)
            .unwrap_or_default()
            .into_iter()
            .map(|mode| (mode.id, bounded_text(&mode.name, 32)))
            .collect();
        let iq_quarantined: HashSet<i64> =
            crate::domain::iq_test::store::load_quarantines(&db, now_unix)
                .unwrap_or_default()
                .into_iter()
                .map(|(provider_id, _)| provider_id)
                .collect();

        let mut selections = Vec::with_capacity(OVERVIEW_CLI_KEYS.len());
        let mut all_provider_ids = Vec::new();
        for cli_key in OVERVIEW_CLI_KEYS {
            let selection = providers::list_enabled_for_gateway_using_active_mode(&db, cli_key)?;
            let route_name = selection
                .sort_mode_id
                .and_then(|mode_id| mode_names.get(&mode_id).cloned())
                .unwrap_or_else(|| "默认".to_string());
            let candidates: Vec<CandidateInfo> = selection
                .providers
                .into_iter()
                .map(|provider| {
                    all_provider_ids.push(provider.id);
                    CandidateInfo {
                        id: provider.id,
                        name: provider.name,
                    }
                })
                .collect();
            selections.push((cli_key, route_name, candidates));
        }

        let spend_limited: HashSet<i64> = provider_limit_usage::list_v1(&db, None)
            .unwrap_or_default()
            .into_iter()
            .filter(|row| row.is_limit_reached())
            .map(|row| row.provider_id)
            .collect();

        let mut oauth_limited = HashSet::new();
        for chunk in
            all_provider_ids.chunks(crate::domain::provider_oauth_limits::MAX_DISPLAY_PROVIDER_IDS)
        {
            for snapshot in crate::domain::provider_oauth_limits::list_display_snapshots(
                &db, chunk, now_unix,
            )
            .unwrap_or_default()
            {
                if snapshot.limited {
                    oauth_limited.insert(snapshot.provider_id);
                }
            }
        }

        let circuit_status: HashMap<i64, crate::gateway::GatewayProviderCircuitStatus> =
            gateway_runtime_access::app_gateway_circuit_status_peek(
                &app_for_circuit,
                &all_provider_ids,
                now_unix,
            )
            .into_iter()
            .map(|status| (status.provider_id, status))
            .collect();

        let gates = EligibilityGates {
            spend_limited: &spend_limited,
            oauth_limited: &oauth_limited,
            iq_quarantined: &iq_quarantined,
            circuit_status: &circuit_status,
            now_unix,
        };

        let mut active_started_at_by_cli = HashMap::new();
        let mut entries = Vec::with_capacity(OVERVIEW_CLI_KEYS.len());
        for (cli_key, route_name, candidates) in selections {
            let active_match = active_by_cli.get(cli_key).map(|(id, name, started_at)| {
                active_started_at_by_cli.insert(cli_key.to_string(), *started_at);
                (*id, name.clone())
            });
            entries.push(resolve_cli_entry(
                cli_key,
                route_name,
                active_match,
                &candidates,
                &gates,
            ));
        }

        let primary_cli_key = choose_primary_cli_key(
            &entries,
            &active_started_at_by_cli,
            &session_expires_by_cli,
            &app_settings.cli_priority_order,
        );

        Ok::<ProvidersPreferredOverview, crate::shared::error::AppError>(
            ProvidersPreferredOverview {
                primary_cli_key,
                entries,
            },
        )
    })
    .await
    .map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn circuit(
        provider_id: i64,
        state: &str,
        cooldown_until: Option<i64>,
    ) -> crate::gateway::GatewayProviderCircuitStatus {
        crate::gateway::GatewayProviderCircuitStatus {
            provider_id,
            state: state.to_string(),
            failure_count: 0,
            failure_threshold: 3,
            open_until: None,
            cooldown_until,
        }
    }

    #[test]
    fn skips_circuit_open_cooldown_iq_quarantine_spend_and_oauth_limited_candidates() {
        let candidates = vec![
            CandidateInfo {
                id: 1,
                name: "Spend".into(),
            },
            CandidateInfo {
                id: 2,
                name: "OAuth".into(),
            },
            CandidateInfo {
                id: 3,
                name: "Quarantined".into(),
            },
            CandidateInfo {
                id: 4,
                name: "OpenCircuit".into(),
            },
            CandidateInfo {
                id: 5,
                name: "Cooldown".into(),
            },
            CandidateInfo {
                id: 6,
                name: "HealthySecond".into(),
            },
        ];
        let spend_limited = HashSet::from([1]);
        let oauth_limited = HashSet::from([2]);
        let iq_quarantined = HashSet::from([3]);
        let circuit_status = HashMap::from([
            (4, circuit(4, "OPEN", None)),
            (5, circuit(5, "CLOSED", Some(2_000))),
            (6, circuit(6, "CLOSED", None)),
        ]);
        let gates = EligibilityGates {
            spend_limited: &spend_limited,
            oauth_limited: &oauth_limited,
            iq_quarantined: &iq_quarantined,
            circuit_status: &circuit_status,
            now_unix: 1_000,
        };

        let entry = resolve_cli_entry("codex", "工作模式".into(), None, &candidates, &gates);
        assert_eq!(entry.state, PreferredProviderState::Preferred);
        assert_eq!(entry.provider_id, Some(6));
        assert_eq!(entry.provider_name.as_deref(), Some("HealthySecond"));
        assert_eq!(entry.route_name, "工作模式");
        assert!(entry.limited_reason.is_none());
    }

    #[test]
    fn reports_all_limited_when_every_candidate_is_blocked() {
        let candidates = vec![
            CandidateInfo {
                id: 1,
                name: "BlockedA".into(),
            },
            CandidateInfo {
                id: 2,
                name: "BlockedB".into(),
            },
        ];
        let spend_limited = HashSet::new();
        let oauth_limited = HashSet::new();
        let iq_quarantined = HashSet::from([1]);
        let circuit_status = HashMap::from([(2, circuit(2, "OPEN", None))]);
        let gates = EligibilityGates {
            spend_limited: &spend_limited,
            oauth_limited: &oauth_limited,
            iq_quarantined: &iq_quarantined,
            circuit_status: &circuit_status,
            now_unix: 1_000,
        };

        let entry = resolve_cli_entry("claude", "默认".into(), None, &candidates, &gates);
        assert_eq!(entry.state, PreferredProviderState::AllLimited);
        assert_eq!(entry.limited_reason.as_deref(), Some("智商熔断"));
        assert!(entry.provider_name.is_none());
    }

    #[test]
    fn active_request_overrides_preferred_and_drives_primary_cli_selection() {
        let empty_set = HashSet::new();
        let empty_circuits = HashMap::new();
        let gates = EligibilityGates {
            spend_limited: &empty_set,
            oauth_limited: &empty_set,
            iq_quarantined: &empty_set,
            circuit_status: &empty_circuits,
            now_unix: 1_000,
        };
        let entries = vec![
            resolve_cli_entry(
                "claude",
                "默认".into(),
                None,
                &[CandidateInfo {
                    id: 1,
                    name: "ClaudePrimary".into(),
                }],
                &gates,
            ),
            resolve_cli_entry(
                "codex",
                "夜间".into(),
                Some((2, "CodexLive".into())),
                &[CandidateInfo {
                    id: 2,
                    name: "CodexLive".into(),
                }],
                &gates,
            ),
            resolve_cli_entry("gemini", "默认".into(), None, &[], &gates),
        ];
        let active_times = HashMap::from([("codex".to_string(), 5_000)]);
        let sessions = HashMap::from([("claude".to_string(), 9_000)]);
        let primary = choose_primary_cli_key(
            &entries,
            &active_times,
            &sessions,
            &["claude".to_string(), "codex".to_string()],
        );
        assert_eq!(primary.as_deref(), Some("codex"));
    }
}
