// Derived from ikaleio/lm-detector lmfpd Rust SDK v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
// Local modifications: application DTOs and persistence-safe analysis models.

use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Error(String);

impl Error {
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

#[derive(Debug, Clone)]
pub(crate) struct Challenge {
    pub id: String,
    pub expected_count: u64,
    pub prompt: String,
}

#[derive(Debug, Clone)]
pub(super) struct Output {
    pub numbers: Vec<u32>,
    pub expected_count: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProviderIqFingerprintDecision {
    Scored,
    Partial,
    Unscorable,
    NotModel,
    Error,
}

pub(super) struct Analysis {
    pub decision: ProviderIqFingerprintDecision,
    pub top_k: Vec<ProviderIqFingerprintCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqFingerprintBankStatus {
    pub ready: bool,
    pub model_count: u32,
    pub built_at: Option<String>,
    pub sha256: Option<String>,
    pub models: Vec<IqFingerprintBankModelOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IqFingerprintBankModelOption {
    pub id: String,
    pub display_name: String,
    pub family: String,
    pub family_name: String,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqFingerprintRunInput {
    pub provider_id: i64,
    pub model_override: Option<String>,
    #[serde(default)]
    #[specta(optional)]
    pub concurrency_override: Option<u8>,
    #[serde(default)]
    #[specta(optional)]
    pub reasoning_effort_override: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqFingerprintCandidate {
    pub model_id: String,
    pub model_name: String,
    pub family_id: String,
    pub family_name: String,
    pub score: f64,
    pub probability: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqFingerprintSample {
    pub challenge_id: String,
    pub expected_count: u64,
    pub parsed_count: usize,
    pub out_of_range_count: usize,
    pub accepted: bool,
    pub response_model: Option<String>,
    pub finish_reason: Option<String>,
    pub usage: Option<crate::domain::iq_test::types::IqTokenUsage>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderIqFingerprintRunDetail {
    pub id: i64,
    pub provider_id: i64,
    pub created_at_ms: i64,
    pub tested_model: String,
    pub response_model: Option<String>,
    pub predicted_model: Option<String>,
    pub confidence: Option<f64>,
    pub decision: ProviderIqFingerprintDecision,
    pub error: Option<String>,
    pub top_k: Vec<ProviderIqFingerprintCandidate>,
    pub samples: Vec<ProviderIqFingerprintSample>,
    pub bank_version: String,
    pub bank_sha256: String,
    pub total_tokens: u64,
    pub is_protected: bool,
}
