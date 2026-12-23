//! Offline model fingerprinting from `ikaleio/lm-detector` v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
//! Local integration uses the app proxy, cache, IQ transport and SQLite.

mod analysis;
pub(crate) mod bank;
mod challenge;
mod codec;
mod features;
mod numeric;
mod ranker;
mod rerank;
pub(crate) mod runner;
mod types;

pub(crate) use types::{
    IqFingerprintBankStatus, ProviderIqFingerprintCandidate, ProviderIqFingerprintDecision,
    ProviderIqFingerprintRunDetail, ProviderIqFingerprintRunInput, ProviderIqFingerprintSample,
};
