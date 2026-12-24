// Derived from ikaleio/lm-detector lmfpd Rust SDK v0.4.0 (MIT, Copyright (c) 2026 xqy2006).
// Local modifications: bounded HTTPS chunk downloads, app proxy, validated app-data cache.

use super::codec;
use super::types::{Error, IqFingerprintBankModelOption, IqFingerprintBankStatus};
use crate::shared::error::{AppError, AppResult};
use crate::{blocking, db};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

const DEFAULT_SOURCES: [&str; 2] = [
    "https://lm.ikale.io/data/",
    "https://cdn.jsdmirror.com/npm/lmfpd-data@latest/",
];
const BUNDLE_LIMIT: usize = 8 * 1024 * 1024;
const COMPRESSED_LIMIT: usize = 32 * 1024 * 1024;
const DETECTOR_LIMIT: usize = 128 * 1024 * 1024;
const DETECTOR: &str = "shared_detector.bin";
const DATA_SCHEMA: &str = "lmfpd-data-v1";
const DETECTOR_SCHEMA: &str = "shared-detector-v2";
static SYNC_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(crate) struct Model {
    pub id: String,
    pub display_name: String,
    pub family: String,
    pub family_name: String,
}

pub(crate) struct ReferenceData {
    pub built_at: String,
    pub detector_sha256: String,
    pub models: Vec<Model>,
    pub ranker: super::ranker::Ranker,
    pub rerank: Option<Vec<Vec<u32>>>,
    pub transitions: bool,
    pub calibration_tau: Option<f64>,
}

#[derive(Deserialize)]
struct Bank {
    built_at: String,
    models: Vec<BankModel>,
}

#[derive(Deserialize)]
struct BankModel {
    id: String,
    display_name: String,
    family: String,
    family_name: String,
    response_count: f64,
}

fn app_error(message: impl Into<String>) -> AppError {
    AppError::new("IQ_FINGERPRINT_ERROR", message.into())
}

fn string<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key)?.as_str()
}

fn strings(value: Option<&Value>) -> Option<Vec<&str>> {
    value?.as_array()?.iter().map(Value::as_str).collect()
}

fn calibration_tau(detector: &Value, model_ids: &[&str]) -> Option<f64> {
    let head = detector.get("calibration")?;
    let binding = head.get("binding")?;
    let shortlist_tau = if detector["rerank_version"] == 2 {
        "transition_tau"
    } else {
        "rerank_tau"
    };
    let tau = head
        .get(if detector.get("rerank").is_some() {
            shortlist_tau
        } else {
            "tau"
        })?
        .as_f64()?;
    let valid = string(head, "schema") == Some("shared-confidence-v2")
        && string(head, "method") == Some("ranking-temperature")
        && tau.is_finite()
        && (0.001..=1000.0).contains(&tau)
        && string(binding, "base_sha256")
            .is_some_and(|hash| Some(hash) == string(detector, "base_sha256"))
        && string(binding, "reference_sha256")
            .is_some_and(|hash| Some(hash) == string(detector, "source_reference_sha256"))
        && strings(binding.get("model_ids")).is_some_and(|ids| ids == model_ids);
    valid.then_some(tau)
}

fn decode_data(
    bundle_bytes: &[u8],
    detector: &[u8],
    expected_sha256: String,
) -> Result<ReferenceData, Error> {
    if sha256(detector) != expected_sha256 {
        return Err(Error::new("Detector SHA-256 does not match bundle.json."));
    }
    let bank: Bank =
        serde_json::from_slice(bundle_bytes).map_err(|_| Error::new("Cannot read bundle.json."))?;
    let decoded =
        codec::decode(detector).ok_or_else(|| Error::new("Cannot read shared_detector.bin."))?;
    let header = &decoded.header;
    let model_ids = strings(header.get("model_ids"))
        .filter(|ids| !ids.is_empty())
        .ok_or_else(|| Error::new("The detector has no model IDs."))?;
    let response_counts = header
        .get("response_counts")
        .and_then(|value| decoded.sized(value, model_ids.len()))
        .ok_or_else(|| Error::new("The detector response counts are invalid."))?;
    let matches = string(header, "schema") == Some(DETECTOR_SCHEMA)
        && !bank.built_at.is_empty()
        && Some(bank.built_at.as_str()) == string(header, "bank_built_at")
        && bank.models.len() == model_ids.len()
        && bank
            .models
            .iter()
            .zip(&model_ids)
            .zip(&response_counts)
            .all(|((model, id), count)| model.id == *id && model.response_count == *count);
    if !matches {
        return Err(Error::new(
            "The reference bank does not match its detector.",
        ));
    }
    let ranker = decoded
        .ranker(model_ids.len())
        .ok_or_else(|| Error::new("Cannot read shared_detector.bin."))?;
    string(header, "base_sha256").ok_or_else(|| Error::new("The detector has no base SHA-256."))?;
    let calibration_tau = calibration_tau(header, &model_ids);
    let rerank = if let Some(value) = header.get("rerank") {
        let rows = value
            .as_array()
            .filter(|rows| rows.len() == model_ids.len())
            .ok_or_else(|| Error::new("Cannot read shared_detector.bin."))?;
        let mut groups = Vec::with_capacity(rows.len());
        for row in rows {
            let numbers = decoded
                .vec(row)
                .ok_or_else(|| Error::new("Cannot read shared_detector.bin."))?;
            groups.push(numbers.into_iter().map(|number| number as u32).collect());
        }
        Some(groups)
    } else {
        None
    };
    Ok(ReferenceData {
        built_at: bank.built_at,
        detector_sha256: expected_sha256,
        models: bank
            .models
            .into_iter()
            .map(|model| Model {
                id: model.id,
                display_name: model.display_name,
                family: model.family,
                family_name: model.family_name,
            })
            .collect(),
        ranker,
        rerank,
        transitions: header["rerank_version"] == 2,
        calibration_tau,
    })
}

fn valid_part(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && !value.contains("..")
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

fn validate_bundle(bytes: &[u8]) -> Result<(Vec<String>, String), Error> {
    if bytes.len() > BUNDLE_LIMIT {
        return Err(Error::new("bundle.json exceeds 8 MiB."));
    }
    let bundle: Value =
        serde_json::from_slice(bytes).map_err(|_| Error::new("bundle.json is invalid JSON."))?;
    if bundle.get("schema").and_then(Value::as_str) != Some(DATA_SCHEMA)
        || bundle.get("detector_schema").and_then(Value::as_str) != Some(DETECTOR_SCHEMA)
    {
        return Err(Error::new("Reference data schema is not supported."));
    }
    let file = bundle
        .get("files")
        .and_then(|files| files.get(DETECTOR))
        .ok_or_else(|| Error::new("bundle.json has no shared detector."))?;
    let sha256 = file
        .get("sha256")
        .and_then(Value::as_str)
        .ok_or_else(|| Error::new("bundle.json has no detector SHA-256."))?
        .to_ascii_lowercase();
    if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(Error::new("bundle.json detector SHA-256 is invalid."));
    }
    let parts = file
        .get("parts")
        .and_then(Value::as_array)
        .filter(|parts| (1..=256).contains(&parts.len()))
        .ok_or_else(|| Error::new("bundle.json has an invalid detector part list."))?;
    let parts = parts
        .iter()
        .map(|part| {
            let name = part
                .as_str()
                .ok_or_else(|| Error::new("bundle.json has an invalid detector part."))?;
            if !valid_part(name) {
                return Err(Error::new(
                    "bundle.json contains an unsafe detector part name.",
                ));
            }
            Ok(name.to_owned())
        })
        .collect::<Result<Vec<_>, Error>>()?;
    Ok((parts, sha256))
}

fn append_limited(bytes: &mut Vec<u8>, chunk: &[u8], limit: usize) -> Result<(), Error> {
    if bytes.len().saturating_add(chunk.len()) > limit {
        return Err(Error::new(
            "Reference data response exceeded its byte limit.",
        ));
    }
    bytes.extend_from_slice(chunk);
    Ok(())
}

async fn get_limited(
    client: &reqwest::Client,
    url: String,
    timeout: Duration,
    bytes: &mut Vec<u8>,
    limit: usize,
) -> Result<(), Error> {
    let mut response = client
        .get(url)
        .timeout(timeout)
        .send()
        .await
        .map_err(|error| Error::new(error.without_url().to_string()))?;
    if !response.status().is_success() {
        return Err(Error::new(format!("HTTP {}", response.status().as_u16())));
    }
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| Error::new(error.without_url().to_string()))?
    {
        append_limited(bytes, &chunk, limit)?;
    }
    Ok(())
}

fn decode_cache(bytes: &[u8]) -> Result<ReferenceData, Error> {
    let invalid_cache = || Error::new("Fingerprint cache is incomplete.");
    let length = u32::from_le_bytes(
        bytes
            .get(..4)
            .ok_or_else(invalid_cache)?
            .try_into()
            .expect("4 bytes"),
    ) as usize;
    let end = 4 + length.min(BUNDLE_LIMIT);
    if length > BUNDLE_LIMIT || bytes.len() > end + DETECTOR_LIMIT {
        return Err(Error::new("Fingerprint cache exceeds its size limit."));
    }
    let bundle = bytes.get(4..end).ok_or_else(invalid_cache)?;
    let (_, expected_sha256) = validate_bundle(bundle)?;
    decode_data(bundle, &bytes[end..], expected_sha256)
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn should_download_parts(local_hash: Option<&str>, remote_hash: &str) -> bool {
    local_hash != Some(remote_hash)
}

fn pack_cache(bundle: &[u8], detector: &[u8]) -> Vec<u8> {
    let length = bundle.len() as u32;
    let mut packed = Vec::with_capacity(4 + bundle.len() + detector.len());
    packed.extend_from_slice(&length.to_le_bytes());
    packed.extend_from_slice(bundle);
    packed.extend_from_slice(detector);
    packed
}

fn cache_path(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    Ok(crate::infra::app_paths::app_data_dir(app)?
        .join("iq-fingerprint")
        .join("data.bin"))
}

fn read_cache(path: &Path) -> AppResult<Option<ReferenceData>> {
    let Some(file) = crate::shared::fs::open_regular_file_no_follow(path)? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take((4 + BUNDLE_LIMIT + DETECTOR_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| app_error(error.to_string()))?;
    match decode_cache(&bytes) {
        Ok(data) => Ok(Some(data)),
        Err(error) => {
            tracing::warn!(%error, "Invalid IQ fingerprint cache");
            Ok(None)
        }
    }
}

fn status(data: Option<&ReferenceData>) -> IqFingerprintBankStatus {
    match data {
        Some(data) => IqFingerprintBankStatus {
            ready: true,
            model_count: data.models.len() as u32,
            built_at: Some(data.built_at.clone()),
            sha256: Some(data.detector_sha256.clone()),
            models: {
                let mut models = data
                    .models
                    .iter()
                    .map(|model| IqFingerprintBankModelOption {
                        id: model.id.clone(),
                        display_name: model.display_name.clone(),
                        family: model.family.clone(),
                        family_name: model.family_name.clone(),
                    })
                    .collect::<Vec<_>>();
                models.sort_by(|left, right| {
                    left.family_name
                        .cmp(&right.family_name)
                        .then_with(|| left.display_name.cmp(&right.display_name))
                        .then_with(|| left.id.cmp(&right.id))
                });
                models
            },
        },
        None => IqFingerprintBankStatus {
            ready: false,
            model_count: 0,
            built_at: None,
            sha256: None,
            models: Vec::new(),
        },
    }
}

pub(crate) async fn sync(
    app: &tauri::AppHandle,
    force: bool,
) -> AppResult<IqFingerprintBankStatus> {
    let data = ensure_synced(app, force).await?;
    Ok(status(Some(&data)))
}

pub(crate) async fn bank_status(app: &tauri::AppHandle) -> AppResult<IqFingerprintBankStatus> {
    let path = cache_path(app)?;
    crate::blocking::run("iq_fingerprint_bank_status", move || {
        Ok::<_, AppError>(status(read_cache(&path)?.as_ref()))
    })
    .await
}

fn write_cache(path: &Path, bundle: &[u8], detector: &[u8]) -> AppResult<()> {
    crate::shared::fs::write_file_atomic(path, &pack_cache(bundle, detector))
}

async fn refresh_source(
    client: &reqwest::Client,
    source: &str,
) -> Result<(Vec<u8>, Vec<u8>, String), Error> {
    let mut bundle = Vec::new();
    get_limited(
        client,
        format!("{source}bundle.json"),
        Duration::from_secs(10),
        &mut bundle,
        BUNDLE_LIMIT,
    )
    .await?;
    let (parts, expected_sha256) = validate_bundle(&bundle)?;
    let compressed = download_parts(client, source, parts).await?;
    Ok((bundle, compressed, expected_sha256))
}

async fn download_parts(
    client: &reqwest::Client,
    source: &str,
    parts: Vec<String>,
) -> Result<Vec<u8>, Error> {
    let mut compressed = Vec::new();
    for part in parts {
        get_limited(
            client,
            format!("{source}chunks/{part}"),
            Duration::from_secs(120),
            &mut compressed,
            COMPRESSED_LIMIT,
        )
        .await?;
    }
    Ok(compressed)
}

pub(crate) async fn load_cached(app: &tauri::AppHandle) -> AppResult<Option<ReferenceData>> {
    let path = cache_path(app)?;
    blocking::run("iq_fingerprint_bank_read", move || read_cache(&path)).await
}

pub(crate) async fn auto_sync_if_changed(app: &tauri::AppHandle, db: &db::Db) -> AppResult<bool> {
    let _sync = SYNC_LOCK.lock().await;
    let cached = load_cached(app).await?;
    let local_hash = cached.as_ref().map(|data| data.detector_sha256.as_str());
    let path = cache_path(app)?;
    let route = crate::gateway::http_client::resolve_app_self_proxy();
    let client = crate::gateway::http_client::with_proxy_route(
        reqwest::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::limited(10)),
        &route,
    )
    .map_err(app_error)?
    .build()
    .map_err(|error| app_error(error.without_url().to_string()))?;
    let mut failures = Vec::new();
    for source in DEFAULT_SOURCES {
        let result = async {
            let mut bundle = Vec::new();
            get_limited(
                &client,
                format!("{source}bundle.json"),
                Duration::from_secs(10),
                &mut bundle,
                BUNDLE_LIMIT,
            )
            .await
            .map_err(|error| app_error(error.to_string()))?;
            let (parts, expected_sha256) =
                validate_bundle(&bundle).map_err(|error| app_error(error.to_string()))?;
            if !should_download_parts(local_hash, &expected_sha256) {
                let db = db.clone();
                blocking::run("iq_fingerprint_sync_check_touch", move || {
                    let conn = db.open_connection()?;
                    crate::domain::iq_test::store::touch_fingerprint_sync_check_at(
                        &conn,
                        crate::shared::time::now_unix_seconds(),
                    )
                })
                .await?;
                return Ok::<bool, AppError>(false);
            }
            let compressed = download_parts(&client, source, parts)
                .await
                .map_err(|error| app_error(error.to_string()))?;
            let (bundle, detector) = blocking::run("iq_fingerprint_bank_decode", move || {
                let detector = decompress(&compressed, DETECTOR_LIMIT)
                    .map_err(|error| app_error(error.to_string()))?;
                decode_data(&bundle, &detector, expected_sha256)
                    .map_err(|error| app_error(error.to_string()))?;
                Ok::<_, AppError>((bundle, detector))
            })
            .await?;
            let write_path = path.clone();
            blocking::run("iq_fingerprint_bank_write", move || {
                write_cache(&write_path, &bundle, &detector)
            })
            .await?;
            let db = db.clone();
            blocking::run("iq_fingerprint_sync_check_touch", move || {
                let conn = db.open_connection()?;
                crate::domain::iq_test::store::touch_fingerprint_sync_check_at(
                    &conn,
                    crate::shared::time::now_unix_seconds(),
                )
            })
            .await?;
            Ok(true)
        }
        .await;
        match result {
            Ok(changed) => return Ok(changed),
            Err(error) => failures.push(format!("{source} ({error})")),
        }
    }
    Err(app_error(format!(
        "无法检查模型指纹参考库更新：{}",
        failures.join("；")
    )))
}

fn decompress(compressed: &[u8], limit: usize) -> Result<Vec<u8>, Error> {
    let mut decoder =
        zstd::stream::Decoder::new(compressed).map_err(|error| Error::new(error.to_string()))?;
    decoder
        .window_log_max(27)
        .map_err(|error| Error::new(error.to_string()))?;
    let mut detector = Vec::new();
    decoder
        .take((limit + 1) as u64)
        .read_to_end(&mut detector)
        .map_err(|error| Error::new(error.to_string()))?;
    if detector.len() > limit {
        return Err(Error::new("Uncompressed detector exceeds 128 MiB."));
    }
    Ok(detector)
}

pub(crate) async fn ensure_synced(app: &tauri::AppHandle, force: bool) -> AppResult<ReferenceData> {
    let path = cache_path(app)?;
    let _sync = SYNC_LOCK.lock().await;
    if !force {
        let path = path.clone();
        if let Some(data) =
            crate::blocking::run("iq_fingerprint_bank_read", move || read_cache(&path)).await?
        {
            return Ok(data);
        }
    }
    let route = crate::gateway::http_client::resolve_app_self_proxy();
    let client = crate::gateway::http_client::with_proxy_route(
        reqwest::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::limited(10)),
        &route,
    )
    .map_err(app_error)?
    .build()
    .map_err(|error| app_error(error.without_url().to_string()))?;
    let mut failures = Vec::new();
    for source in DEFAULT_SOURCES {
        let (bundle, compressed, expected_sha256) =
            match tokio::time::timeout(Duration::from_secs(120), refresh_source(&client, source))
                .await
            {
                Ok(Ok(download)) => download,
                Ok(Err(error)) => {
                    failures.push(format!("{source} ({error})"));
                    continue;
                }
                Err(_) => {
                    failures.push(format!("{source} (下载超时)"));
                    continue;
                }
            };
        let data = crate::blocking::run("iq_fingerprint_bank_decode", move || {
            let decoded = decompress(&compressed, DETECTOR_LIMIT).and_then(|detector| {
                let data = decode_data(&bundle, &detector, expected_sha256)?;
                Ok((bundle, detector, data))
            });
            Ok::<_, AppError>(decoded)
        })
        .await?;
        match data {
            Ok((bundle, detector, data)) => {
                crate::blocking::run("iq_fingerprint_bank_write", move || {
                    write_cache(&path, &bundle, &detector)
                })
                .await?;
                return Ok(data);
            }
            Err(error) => failures.push(format!("{source} ({error})")),
        }
    }
    Err(app_error(format!(
        "无法下载模型指纹参考库：{}",
        failures.join("；")
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::iq_test::fingerprint::{
        analysis::analyze_outputs, types::Output, ProviderIqFingerprintDecision,
    };
    use serde_json::json;

    fn synthetic_detector() -> (Value, Vec<u8>) {
        let preprocessing = |size| json!({"mean": vec![0.; size], "scale": vec![1.; size]});
        let h = [355, 74].map(preprocessing);
        let features = |size| {
            json!({
                "feature_mean": vec![0.; size],
                "feature_scale": vec![1.; size],
                "centroids": vec![vec![0.; size]; 2],
                "nuisance_basis": [],
            })
        };
        let mut ordered = features(74);
        ordered["environment_centroids"] = json!([vec![vec![0.; 74]; 2]]);
        let positional_params = [355, 74, 102, 220].map(preprocessing);
        let header = json!({
            "schema": DETECTOR_SCHEMA,
            "bank_built_at": "2026-01-01",
            "base_sha256": "base",
            "source_reference_sha256": "reference",
            "model_ids": ["a", "b"],
            "response_counts": [7, 9],
            "calibration": {
                "schema": "shared-confidence-v2",
                "method": "ranking-temperature",
                "tau": 2.0,
                "binding": {"base_sha256": "base", "reference_sha256": "reference", "model_ids": ["a", "b"]},
            },
            "ranker": {
                "head_params": h,
                "full_params": h,
                "lda_weights": vec![vec![0.; 429]; 2],
                "lda_bias": {"$f32": 0, "n": 2},
                "references": vec![vec![vec![0.; 429]]; 2],
                "bank": {"hellinger": features(355), "ordered_blocks": ordered},
                "blend": {"frequency": 1.0, "positional": 0.0},
                "positional": {
                    "params": positional_params,
                    "weights": vec![vec![0.; 751]; 2],
                    "bias": [0, 0],
                },
            },
        });
        let header = serde_json::to_vec(&header).unwrap();
        let mut detector = (header.len() as u32).to_le_bytes().to_vec();
        detector.extend(header);
        detector.resize(detector.len().next_multiple_of(4), 0);
        for (a, b) in 0.0_f32.to_le_bytes().into_iter().zip(1.0_f32.to_le_bytes()) {
            detector.extend([a, b]);
        }
        let bundle = json!({
            "schema": DATA_SCHEMA,
            "detector_schema": DETECTOR_SCHEMA,
            "built_at": "2026-01-01",
            "models": [
                {"id": "a", "display_name": "A", "family": "a", "family_name": "A", "response_count": 7},
                {"id": "b", "display_name": "B", "family": "b", "family_name": "B", "response_count": 9},
            ],
            "files": {(DETECTOR): {"sha256": sha256(&detector), "parts": ["part.bin"]}},
        });
        (bundle, detector)
    }

    #[test]
    fn rejects_unsafe_parts_and_invalid_bundle() {
        let (mut bundle, _) = synthetic_detector();
        for value in ["", ".", "..", "../part", "a/b", "a\\b", "a..b", "%2fpart"] {
            bundle["files"][DETECTOR]["parts"] = json!([value]);
            assert!(
                validate_bundle(&serde_json::to_vec(&bundle).unwrap()).is_err(),
                "accepted unsafe part {value}"
            );
        }
        for count in [0, 257] {
            bundle["files"][DETECTOR]["parts"] = json!(vec!["part.bin"; count]);
            assert!(validate_bundle(&serde_json::to_vec(&bundle).unwrap()).is_err());
        }
        assert!(validate_bundle(&vec![0; BUNDLE_LIMIT + 1]).is_err());
        assert!(
            validate_bundle(br#"{"schema":"other","detector_schema":"shared-detector-v2"}"#)
                .is_err()
        );
    }

    #[test]
    fn streamed_chunks_and_decompression_stop_at_their_byte_budgets() {
        let mut bytes = Vec::new();
        append_limited(&mut bytes, b"first", 8).unwrap();
        append_limited(&mut bytes, b"end", 8).unwrap();
        assert!(append_limited(&mut bytes, b"!", 8).is_err());
        assert_eq!(bytes.as_slice(), b"firstend");
        let compressed = zstd::stream::encode_all(bytes.as_slice(), 1).unwrap();
        assert_eq!(decompress(&compressed, 8).unwrap(), bytes);
        assert!(decompress(&compressed, 7).is_err());
    }

    #[test]
    fn cache_rejects_hash_and_bank_header_mismatches() {
        let (bundle, detector) = synthetic_detector();
        let encoded = pack_cache(&serde_json::to_vec(&bundle).unwrap(), &detector);
        let decoded = decode_cache(&encoded).unwrap();
        assert_eq!(decoded.built_at, "2026-01-01");
        assert_eq!(decoded.detector_sha256, sha256(&detector));
        assert_eq!(decoded.models[1].id, "b");
        let mut corrupted = encoded;
        *corrupted.last_mut().unwrap() ^= 1;
        assert!(decode_cache(&corrupted)
            .err()
            .unwrap()
            .to_string()
            .contains("SHA-256"));
        for (key, value) in [
            ("built_at", json!("2026-01-02")),
            ("models", json!([bundle["models"][1], bundle["models"][0]])),
        ] {
            let mut mismatched = bundle.clone();
            mismatched[key] = value;
            assert!(decode_cache(&pack_cache(
                &serde_json::to_vec(&mismatched).unwrap(),
                &detector
            ))
            .is_err());
        }
        let mut mismatched = bundle;
        mismatched["models"][1]["response_count"] = json!(8);
        assert!(decode_cache(&pack_cache(
            &serde_json::to_vec(&mismatched).unwrap(),
            &detector
        ))
        .is_err());
    }

    #[test]
    fn scores_synthetic_detector_and_calibrates_only_complete_groups() {
        let (bundle, detector) = synthetic_detector();
        let data = decode_cache(&pack_cache(
            &serde_json::to_vec(&bundle).unwrap(),
            &detector,
        ))
        .unwrap();
        let mut outputs = std::array::from_fn(|_| Output {
            numbers: [1, 300].into_iter().cycle().take(300).collect(),
            expected_count: 300,
        });
        let scored = analyze_outputs(&outputs, &data).unwrap();
        assert_eq!(scored.decision, ProviderIqFingerprintDecision::Scored);
        assert_eq!(scored.top_k[0].model_id, "b");
        assert!(scored.top_k[0].probability.unwrap() > 0.9);
        outputs[0].numbers.clear();
        let partial = analyze_outputs(&outputs, &data).unwrap();
        assert_eq!(partial.decision, ProviderIqFingerprintDecision::Partial);
        assert_eq!(partial.top_k[0].probability, None);
        for output in &mut outputs {
            output.numbers = vec![1; 300];
        }
        assert_eq!(
            analyze_outputs(&outputs, &data).unwrap().decision,
            ProviderIqFingerprintDecision::NotModel
        );
        for output in &mut outputs {
            output.numbers.clear();
        }
        assert_eq!(
            analyze_outputs(&outputs, &data).unwrap().decision,
            ProviderIqFingerprintDecision::Unscorable
        );
    }

    #[test]
    fn atomic_cache_replace_overwrites_existing_file() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("iq-fingerprint/data.bin");
        let (bundle, detector) = synthetic_detector();
        write_cache(&path, &serde_json::to_vec(&bundle).unwrap(), &detector).unwrap();
        let mut updated = bundle;
        updated["models"][0]["display_name"] = json!("Updated");
        write_cache(&path, &serde_json::to_vec(&updated).unwrap(), &detector).unwrap();
        assert_eq!(
            read_cache(&path).unwrap().unwrap().models[0].display_name,
            "Updated"
        );
    }

    #[test]
    fn bank_status_models_are_sorted_by_family_display_name_and_id() {
        let (bundle, detector) = synthetic_detector();
        let mut data = decode_cache(&pack_cache(
            &serde_json::to_vec(&bundle).unwrap(),
            &detector,
        ))
        .unwrap();
        data.models = vec![
            Model {
                id: "z".into(),
                display_name: "B".into(),
                family: "f".into(),
                family_name: "Family".into(),
            },
            Model {
                id: "b".into(),
                display_name: "A".into(),
                family: "f".into(),
                family_name: "Family".into(),
            },
            Model {
                id: "a".into(),
                display_name: "A".into(),
                family: "f".into(),
                family_name: "Family".into(),
            },
            Model {
                id: "x".into(),
                display_name: "A".into(),
                family: "a".into(),
                family_name: "Alpha".into(),
            },
        ];
        let ids = status(Some(&data))
            .models
            .into_iter()
            .map(|model| model.id)
            .collect::<Vec<_>>();
        assert_eq!(ids, ["x", "a", "b", "z"]);
    }

    #[test]
    fn matching_local_and_remote_hash_skips_detector_part_download() {
        assert!(!should_download_parts(Some("abc123"), "abc123"));
        assert!(should_download_parts(Some("abc123"), "def456"));
        assert!(should_download_parts(None, "def456"));
    }
}
