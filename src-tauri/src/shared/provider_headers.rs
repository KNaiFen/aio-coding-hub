//! Validates, persists and injects provider-owned HTTP request headers.

use crate::shared::error::{AppError, AppResult};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fmt;

const MAX_HEADERS: usize = 32;
const MAX_NAME_BYTES: usize = 128;
const MAX_VALUE_BYTES: usize = 8 * 1024;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct ProviderCustomHeader {
    pub name: String,
    pub value: String,
}

impl fmt::Debug for ProviderCustomHeader {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProviderCustomHeader")
            .field("name", &self.name)
            .field("value", &"[REDACTED]")
            .finish()
    }
}

fn protected(name: &str) -> bool {
    matches!(
        name,
        "host"
            | "content-length"
            | "transfer-encoding"
            | "connection"
            | "keep-alive"
            | "te"
            | "trailer"
            | "upgrade"
            | "proxy-authorization"
            | "proxy-connection"
            | "content-type"
            | "content-encoding"
            | "authorization"
            | "x-api-key"
            | "x-goog-api-key"
            | "cookie"
            | "set-cookie"
            | "anthropic-version"
            | "anthropic-beta"
            | "originator"
            | "user-agent"
            | "chatgpt-account-id"
            | "session_id"
            | "x-session-id"
            | "conversation_id"
            | "forwarded"
            | "x-real-ip"
    ) || ["x-stainless-", "x-aio-", "x-forwarded-"]
        .iter()
        .any(|prefix| name.starts_with(prefix))
}

fn validated(raw: &ProviderCustomHeader) -> AppResult<(HeaderName, HeaderValue)> {
    let invalid = || AppError::new("SEC_INVALID_INPUT", "invalid provider custom header");
    if raw.name.len() > MAX_NAME_BYTES
        || raw.value.len() > MAX_VALUE_BYTES
        || raw.name.chars().any(char::is_control)
        || raw.value.chars().any(char::is_control)
        || HeaderValue::from_str(&raw.value).is_err()
    {
        return Err(invalid());
    }
    let name =
        HeaderName::from_bytes(raw.name.trim_matches(' ').as_bytes()).map_err(|_| invalid())?;
    if protected(name.as_str()) {
        return Err(AppError::new(
            "SEC_INVALID_INPUT",
            "provider custom header name is protected",
        ));
    }
    let value = raw.value.trim_matches(' ');
    if value.is_empty() {
        return Err(invalid());
    }
    let mut value = HeaderValue::from_str(value).map_err(|_| invalid())?;
    value.set_sensitive(true);
    Ok((name, value))
}

pub(crate) fn normalize_provider_custom_headers(
    raw: Vec<ProviderCustomHeader>,
    is_bridge: bool,
) -> AppResult<Vec<ProviderCustomHeader>> {
    if is_bridge && !raw.is_empty() {
        return Err(AppError::new(
            "SEC_INVALID_INPUT",
            "bridge providers cannot have custom headers",
        ));
    }
    if raw.len() > MAX_HEADERS {
        return Err(AppError::new(
            "SEC_INVALID_INPUT",
            "too many provider custom headers",
        ));
    }
    let mut seen = HashSet::with_capacity(raw.len());
    let mut normalized = Vec::with_capacity(raw.len());
    for header in raw {
        let (name, _) = validated(&header)?;
        if !seen.insert(name.clone()) {
            return Err(AppError::new(
                "SEC_INVALID_INPUT",
                "duplicate provider custom header name",
            ));
        }
        normalized.push(ProviderCustomHeader {
            name: name.to_string(),
            value: header.value.trim_matches(' ').to_owned(),
        });
    }
    normalized.sort_unstable_by(|a, b| a.name.cmp(&b.name));
    Ok(normalized)
}

pub(crate) fn parse_provider_custom_headers_json(
    raw: &str,
) -> rusqlite::Result<Vec<ProviderCustomHeader>> {
    let invalid = || {
        rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            "invalid stored provider custom headers".into(),
        )
    };
    let parsed = serde_json::from_str(raw).map_err(|_| invalid())?;
    normalize_provider_custom_headers(parsed, false).map_err(|_| invalid())
}

pub(crate) fn serialize_provider_custom_headers_json(
    headers: &[ProviderCustomHeader],
) -> AppResult<String> {
    serde_json::to_string(headers)
        .map_err(|_| AppError::new("SYSTEM_ERROR", "failed to encode provider custom headers"))
}

pub(crate) fn inject_provider_custom_headers(
    headers: &mut HeaderMap,
    custom_headers: &[ProviderCustomHeader],
) -> AppResult<()> {
    for header in custom_headers {
        let (name, value) = validated(header)?;
        headers.insert(name, value);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_raw_bounds_reserved_names_and_case_insensitive_duplicates() {
        let make = |name: &str, value: &str| ProviderCustomHeader {
            name: name.into(),
            value: value.into(),
        };
        let marker = "synthetic-tenant-marker";
        let normalized = normalize_provider_custom_headers(
            vec![make(" X-Tenant ", " synthetic-tenant-marker ")],
            false,
        )
        .unwrap();
        assert_eq!(normalized, vec![make("x-tenant", marker)]);
        assert!(!format!("{normalized:?}").contains(marker));
        let mut headers = HeaderMap::new();
        inject_provider_custom_headers(&mut headers, &normalized).unwrap();
        assert_eq!(headers["x-tenant"], marker);
        assert!(headers["x-tenant"].is_sensitive());

        for name in [
            "HOST",
            "Content-Length",
            "Transfer-Encoding",
            "Connection",
            "Keep-Alive",
            "Te",
            "Trailer",
            "Upgrade",
            "Proxy-Authorization",
            "Proxy-Connection",
            "Content-Type",
            "Content-Encoding",
            "Authorization",
            "X-API-Key",
            "X-Goog-Api-Key",
            "Cookie",
            "Set-Cookie",
            "Anthropic-Version",
            "Anthropic-Beta",
            "Originator",
            "User-Agent",
            "ChatGPT-Account-ID",
            "Session_ID",
            "X-Session-ID",
            "Conversation_ID",
            "X-Stainless-X",
            "X-AIO-X",
            "X-Forwarded-For",
            "Forwarded",
            "X-Real-IP",
            "bad name",
            " ",
        ] {
            let error =
                normalize_provider_custom_headers(vec![make(name, marker)], false).unwrap_err();
            assert_eq!(error.code(), "SEC_INVALID_INPUT");
            assert!(!error.to_string().contains(marker));
            assert!(inject_provider_custom_headers(&mut headers, &[make(name, marker)]).is_err());
        }

        for raw in [
            vec![make("X-Tenant", marker), make("x-tenant", marker)],
            vec![make("x-tenant", " ")],
            vec![make("x-tenant", &format!("{marker}\r\n"))],
            vec![make("\tX-Tenant", marker)],
            vec![make("x-tenant", &"a".repeat(MAX_VALUE_BYTES + 1))],
            vec![make(&"x".repeat(MAX_NAME_BYTES + 1), marker)],
            (0..=MAX_HEADERS)
                .map(|i| make(&format!("x-{i}"), marker))
                .collect(),
        ] {
            let error = normalize_provider_custom_headers(raw, false).unwrap_err();
            assert_eq!(error.code(), "SEC_INVALID_INPUT");
            assert!(!error.to_string().contains(marker));
        }
        assert!(normalize_provider_custom_headers(
            vec![make(
                &"x".repeat(MAX_NAME_BYTES),
                &"a".repeat(MAX_VALUE_BYTES)
            )],
            false,
        )
        .is_ok());
    }
}
