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

pub(crate) fn generate_case_challenges() -> [(String, u64); 3] {
    challenge::generate_challenges().map(|challenge| (challenge.prompt, challenge.expected_count))
}

pub(crate) fn analyze_case_samples(
    texts: [&str; 3],
    counts: [u64; 3],
    data: &bank::ReferenceData,
) -> Result<
    (
        ProviderIqFingerprintDecision,
        Vec<ProviderIqFingerprintCandidate>,
    ),
    String,
> {
    let outputs = std::array::from_fn(|index| types::Output {
        numbers: features::parse_numbers(texts[index]),
        expected_count: counts[index],
    });
    analysis::analyze_outputs(&outputs, data)
        .map(|analysis| (analysis.decision, analysis.top_k))
        .map_err(|error| error.to_string())
}

pub(crate) fn is_valid_case_sample(text: &str, count: u64) -> bool {
    features::parse_numbers(text).len() as u64 >= features::minimum_numbers(count)
}

pub(crate) use types::{
    IqFingerprintBankStatus, ProviderIqFingerprintCandidate, ProviderIqFingerprintDecision,
    ProviderIqFingerprintRunDetail, ProviderIqFingerprintRunInput, ProviderIqFingerprintSample,
};
