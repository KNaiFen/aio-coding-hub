//! Usage: isolated provider IQ-test domain engine.

pub(crate) mod client_sim;
pub(crate) mod evaluator;
pub(crate) mod fingerprint;
pub(crate) mod judge;
pub(crate) mod presets;
pub(crate) mod store;
pub(crate) mod timeline;
pub(crate) mod transport;
pub(crate) mod types;

pub(crate) const IQ_TEST_CAPTURE_REQUEST_EVENT: &str = "iq_test:capture_request";
pub(crate) const IQ_TEST_UPDATED_EVENT: &str = "iq_test:updated";

pub(crate) fn default_test_model(cli_key: &str) -> &'static str {
    match cli_key {
        "claude" => "claude-sonnet-4-6",
        "gemini" => "gemini-2.0-flash",
        "codex" => crate::settings::DEFAULT_CODEX_PROVIDER_TEST_MODEL,
        _ => "gpt-4.1-mini",
    }
}
