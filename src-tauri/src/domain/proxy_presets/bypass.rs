use super::{MAX_BYPASS_RULES_PER_PRESET, MAX_BYPASS_RULE_LEN};
use crate::shared::error::AppResult;
use reqwest::Url;
use std::collections::HashSet;
use std::net::IpAddr;

#[derive(Clone, Eq, Hash, PartialEq)]
enum HostRule {
    Domain(String, DomainMatch),
    Ip(IpAddr, u8),
}

#[derive(Clone, Copy, Eq, Hash, PartialEq)]
enum DomainMatch {
    Exact,
    Subdomains,
    DomainAndSubdomains,
}

#[derive(Clone, Eq, Hash, PartialEq)]
struct Rule {
    host: HostRule,
    port: Option<u16>,
}

#[derive(Clone, Default)]
pub(crate) struct ProxyBypassMatcher(Vec<Rule>);

fn ip(raw: &str) -> Option<IpAddr> {
    if let Some(inner) = raw
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
    {
        inner.parse().ok().map(IpAddr::V6)
    } else {
        raw.parse().ok()
    }
}

fn canonical_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(value) => value.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        IpAddr::V4(_) => ip,
    }
}

fn ascii_number<T: std::str::FromStr>(value: &str) -> Option<T> {
    if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()) {
        value.parse().ok()
    } else {
        None
    }
}

fn port(value: &str) -> Option<u16> {
    ascii_number(value).filter(|&parsed| parsed != 0)
}

fn ip_rule(ip: IpAddr, prefix: Option<u8>) -> Option<HostRule> {
    let width = if ip.is_ipv4() { 32 } else { 128 };
    let prefix = prefix.unwrap_or(width);
    if prefix > width {
        return None;
    }
    let (ip, prefix) = match canonical_ip(ip) {
        IpAddr::V4(address) if ip.is_ipv6() && prefix >= 96 => (IpAddr::V4(address), prefix - 96),
        _ => (ip, prefix),
    };
    Some(HostRule::Ip(network_address(ip, prefix), prefix))
}

fn network_address(ip: IpAddr, prefix: u8) -> IpAddr {
    match ip {
        IpAddr::V4(value) => {
            let mask = u32::MAX.checked_shl((32 - prefix).into()).unwrap_or(0);
            IpAddr::V4((u32::from(value) & mask).into())
        }
        IpAddr::V6(value) => {
            let mask = u128::MAX.checked_shl((128 - prefix).into()).unwrap_or(0);
            IpAddr::V6((u128::from(value) & mask).into())
        }
    }
}

fn parse_rule(value: &str) -> Option<Rule> {
    if let Some((host, tail)) = value.split_once('/') {
        let (prefix, port) = if let Some((prefix, suffix)) = tail.split_once(':') {
            (ascii_number(prefix)?, Some(port(suffix)?))
        } else {
            (ascii_number(tail)?, None)
        };
        return Some(Rule {
            host: ip_rule(ip(host)?, Some(prefix))?,
            port,
        });
    }
    if let Some(address) = ip(value) {
        return Some(Rule {
            host: ip_rule(address, None)?,
            port: None,
        });
    }
    let (host, port) = if value.starts_with('[') {
        let end = value.find(']')?;
        (
            &value[..=end],
            Some(port(value[end + 1..].strip_prefix(':')?)?),
        )
    } else if let Some((host, suffix)) = value.split_once(':') {
        (host, Some(port(suffix)?))
    } else {
        (value, None)
    };
    if let Some(address) = ip(host) {
        return Some(Rule {
            host: ip_rule(address, None)?,
            port,
        });
    }
    let (domain, kind) = if let Some(domain) = host.strip_prefix("*.") {
        (domain, DomainMatch::Subdomains)
    } else if let Some(domain) = host.strip_prefix('.') {
        (domain, DomainMatch::DomainAndSubdomains)
    } else {
        (host, DomainMatch::Exact)
    };
    let domain = domain.strip_suffix('.').unwrap_or(domain);
    if domain.len() > 253
        || domain
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'.')
        || !domain.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
    {
        return None;
    }
    Some(Rule {
        host: HostRule::Domain(domain.to_ascii_lowercase(), kind),
        port,
    })
}

impl ProxyBypassMatcher {
    pub(crate) fn compile(rules: &[String]) -> AppResult<(Vec<String>, Self)> {
        if rules.len() > MAX_BYPASS_RULES_PER_PRESET {
            return Err("SEC_INVALID_INPUT: too many proxy bypass rules".into());
        }
        let mut seen = HashSet::new();
        let mut normalized = Vec::new();
        let mut parsed = Vec::new();
        for (index, raw) in rules.iter().enumerate() {
            let raw = raw.trim();
            if raw.is_empty() {
                continue;
            }
            let rule = (raw.len() <= MAX_BYPASS_RULE_LEN)
                .then(|| parse_rule(raw))
                .flatten()
                .ok_or_else(|| {
                    format!(
                        "SEC_INVALID_INPUT: invalid proxy bypass rule at row {}",
                        index + 1
                    )
                })?;
            if seen.insert(rule.clone()) {
                normalized.push(raw.to_string());
                parsed.push(rule);
            }
        }
        Ok((normalized, Self(parsed)))
    }

    pub(crate) fn matches(&self, url: &Url) -> bool {
        let Some(host) = url.host_str() else {
            return false;
        };
        let address = ip(host);
        let port = url.port_or_known_default();
        self.0.iter().any(|rule| {
            if rule.port.is_some() && rule.port != port {
                return false;
            }
            match &rule.host {
                HostRule::Ip(network, prefix) => address.is_some_and(|address| {
                    // Keep an IPv4-mapped address available to both IPv4 and IPv6 rules.
                    let address = if network.is_ipv4() {
                        canonical_ip(address)
                    } else {
                        address
                    };
                    address.is_ipv4() == network.is_ipv4()
                        && network_address(address, *prefix) == *network
                }),
                HostRule::Domain(domain, kind) => {
                    if address.is_some() {
                        return false;
                    }
                    let host = host.strip_suffix('.').unwrap_or(host);
                    let exact = host.eq_ignore_ascii_case(domain);
                    let subdomain = host.len() > domain.len()
                        && host.as_bytes()[host.len() - domain.len() - 1] == b'.'
                        && host
                            .get(host.len() - domain.len()..)
                            .is_some_and(|suffix| suffix.eq_ignore_ascii_case(domain));
                    match kind {
                        DomainMatch::Exact => exact,
                        DomainMatch::Subdomains => subdomain,
                        DomainMatch::DomainAndSubdomains => exact || subdomain,
                    }
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bypass_matches_only_the_requested_host_kind_and_effective_port() {
        for (rule, target, expected) in [
            ("api.internal.", "https://API.INTERNAL./", true),
            ("api.internal", "http://other.api.internal/", false),
            ("*.example.com", "https://a.b.example.com/", true),
            ("*.example.com", "https://example.com/", false),
            (".example.com", "https://example.com/", true),
            (".example.com", "https://a.example.com/", true),
            (".example.com", "https://fakeexample.com/", false),
            ("127.0.0.1", "http://[::ffff:127.0.0.1]/", true),
            ("::ffff:127.0.0.1", "http://127.0.0.1/", true),
            ("[::1]", "http://[::1]/", true),
            ("10.0.0.0/8", "http://10.41.0.1/", true),
            ("10.0.0.0/8", "http://example.com/", false),
            ("172.16.0.0/12", "http://172.32.0.1/", false),
            ("192.168.0.0/16", "http://[::ffff:192.168.10.2]/", true),
            ("fc00::/7", "http://[fd00::5]/", true),
            ("fc00::/7", "http://[fe00::5]/", false),
            ("127.0.0.1:11434", "http://127.0.0.1:11434/", true),
            ("localhost:8080", "http://localhost/", false),
            ("localhost:80", "http://localhost/", true),
            ("[::1]:8080", "http://[::1]:8080/", true),
            ("*.local:8443", "https://unit.local:8443/", true),
            ("*.local:8443", "https://unit.local/", false),
        ] {
            let (_, matcher) = ProxyBypassMatcher::compile(&[rule.to_string()]).unwrap();
            assert_eq!(
                matcher.matches(&Url::parse(target).unwrap()),
                expected,
                "{rule}: {target}"
            );
        }
    }

    #[test]
    fn bypass_normalizes_duplicates_and_rejects_invalid_rules() {
        let (rules, _) = ProxyBypassMatcher::compile(
            &[" ", " Localhost ", "LOCALHOST.", "10.0.0.1/8", "10.0.0.0/8"].map(str::to_string),
        )
        .unwrap();
        assert_eq!(rules, ["Localhost", "10.0.0.1/8"]);
        for invalid in [
            "*",
            "*.",
            ":80",
            "localhost:0",
            "localhost:bogus",
            "[::1]:65536",
            "example.com/path",
            "10.0.0.0/33",
            "fc00::/129",
            "api..internal",
            "999.1.2.3",
        ] {
            assert!(
                ProxyBypassMatcher::compile(&[invalid.to_string()]).is_err(),
                "{invalid}"
            );
        }
    }
}
