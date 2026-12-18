use super::{
    ProxyBypassMatcher, ProxyPresetExport, MAX_PROXY_PASSWORD_LEN, MAX_PROXY_PRESET_NAME_LEN,
    MAX_PROXY_URL_LEN, MAX_PROXY_USERNAME_LEN,
};
use crate::shared::error::{AppError, AppResult};
use reqwest::Url;

pub(crate) fn normalize_preset(preset: &mut ProxyPresetExport) -> AppResult<()> {
    preset.name = preset.name.trim().to_string();
    if preset.name.is_empty() || preset.name.chars().count() > MAX_PROXY_PRESET_NAME_LEN {
        return Err(invalid("proxy preset name must contain 1–100 characters"));
    }
    if !crate::shared::uuid::is_canonical_uuid_v4(&preset.preset_uuid) {
        return Err(invalid(
            "proxy preset identifier must be a canonical UUIDv4",
        ));
    }
    preset.username = preset.username.trim().to_string();
    let url = proxy_address(&preset.proxy_url)?;
    effective_proxy_url(&url, &preset.username, &preset.password)?;
    preset.proxy_url = url.into();
    (preset.bypass_rules, _) = ProxyBypassMatcher::compile(&preset.bypass_rules)?;
    Ok(())
}

pub(super) fn proxy_address(raw: &str) -> AppResult<Url> {
    let raw = raw.trim();
    let mut url = parse_proxy_url(raw)?;
    let raw_authority = raw.split_once("://").map(|(_, suffix)| {
        suffix
            .split(['/', '\\', '?', '#'])
            .next()
            .unwrap_or_default()
    });
    if !url.username().is_empty()
        || url.password().is_some()
        || raw_authority.is_some_and(|value| value.contains('@'))
    {
        return Err(invalid("proxy address cannot contain inline credentials"));
    }
    url.set_path("");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

pub(super) fn parse_proxy_url(raw: &str) -> AppResult<Url> {
    if raw.len() > MAX_PROXY_URL_LEN || raw.chars().any(char::is_control) {
        return Err(invalid(
            "proxy address is too long or contains control characters",
        ));
    }
    let mut url = Url::parse(raw).map_err(|_| invalid("invalid proxy address"))?;
    if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h") {
        return Err(invalid(
            "proxy address must use http, https, socks5, or socks5h",
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| invalid("proxy address must contain a host"))?;
    let canonical_host = Url::parse(&format!("http://{host}/"))
        .map_err(|_| invalid("proxy address host is invalid"))?;
    if canonical_host.host_str().is_none() || url.port() == Some(0) {
        return Err(invalid("proxy address must contain a valid host and port"));
    }
    if url.scheme().starts_with("socks") {
        url.set_host(canonical_host.host_str())
            .map_err(|_| invalid("proxy address host is invalid"))?;
    }
    if url.scheme().starts_with("socks") && url.port().is_none() {
        url.set_port(Some(1080))
            .expect("SOCKS proxy URL has a host");
    }
    Ok(url)
}

fn encode_userinfo(value: &str) -> String {
    use std::fmt::Write;

    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(char::from(byte));
        } else {
            write!(&mut encoded, "%{byte:02X}").expect("writing to String");
        }
    }
    encoded
}

pub(crate) fn decode_userinfo(value: &str) -> AppResult<String> {
    let mut out = Vec::with_capacity(value.len());
    let mut bytes = value.as_bytes();
    while let Some((&byte, rest)) = bytes.split_first() {
        if let (b'%', [high, low, tail @ ..]) = (byte, rest) {
            if let (Some(high), Some(low)) = (
                char::from(*high).to_digit(16),
                char::from(*low).to_digit(16),
            ) {
                out.push(((high << 4) | low) as u8);
                bytes = tail;
                continue;
            }
        }
        out.push(byte);
        bytes = rest;
    }
    String::from_utf8(out).map_err(|_| invalid("invalid UTF-8 in legacy proxy credentials"))
}

pub(crate) fn effective_proxy_url(address: &Url, username: &str, password: &str) -> AppResult<Url> {
    if username.len() > MAX_PROXY_USERNAME_LEN || password.len() > MAX_PROXY_PASSWORD_LEN {
        return Err(invalid("proxy credentials are too long"));
    }
    if username.is_empty() && !password.is_empty() {
        return Err(invalid(
            "proxy credentials require a username when a password is set",
        ));
    }
    if matches!(address.scheme(), "socks5" | "socks5h")
        && (username.len() > 255 || password.len() > 255)
    {
        return Err(invalid(
            "SOCKS5 proxy credentials must be at most 255 bytes each",
        ));
    }
    let mut url = address.clone();
    if !username.is_empty() {
        url.set_username(&encode_userinfo(username))
            .map_err(|_| invalid("invalid proxy username"))?;
        url.set_password(Some(&encode_userinfo(password)))
            .map_err(|_| invalid("invalid proxy password"))?;
    }
    reqwest::Proxy::all(url.clone())
        .map_err(|_| invalid("invalid proxy address or credentials"))?;
    Ok(url)
}

pub(crate) fn validate_binding(
    mode_is_preset: bool,
    uuid: Option<&str>,
    exists: impl FnOnce(&str) -> AppResult<bool>,
) -> AppResult<()> {
    match (mode_is_preset, uuid) {
        (false, None) => Ok(()),
        (true, Some(uuid)) if crate::shared::uuid::is_canonical_uuid_v4(uuid) && exists(uuid)? => {
            Ok(())
        }
        (true, _) => Err(invalid("a preset route requires an existing proxy preset")),
        (false, Some(_)) => Err(invalid("only a preset route may reference a proxy preset")),
    }
}

fn invalid(message: &str) -> AppError {
    AppError::new("SEC_INVALID_INPUT", message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_are_encoded_once_and_percent_is_literal() {
        let strong = "%40@:# password";
        for scheme in ["http", "https", "socks5", "socks5h"] {
            let address = proxy_address(&format!("{scheme}://127.0.0.1:4567")).unwrap();
            let url = effective_proxy_url(&address, "user% @:#", strong).unwrap();
            assert_eq!(url.username(), "user%25%20%40%3A%23");
            assert_eq!(url.password(), Some("%2540%40%3A%23%20password"));
            assert!(decode_userinfo(url.password().unwrap()).unwrap() == strong);
        }
        assert!(decode_userinfo("literal%zz%25").unwrap() == "literal%zz%");
    }

    #[test]
    fn rejects_inline_credentials_without_echoing_them() {
        let error = proxy_address("http://fake-user:fake-secret@localhost:4567").unwrap_err();
        assert!(!error.to_string().contains("fake-user"));
        assert!(!error.to_string().contains("fake-secret"));
        assert!(proxy_address("http://@localhost:4567").is_err());
    }
}
