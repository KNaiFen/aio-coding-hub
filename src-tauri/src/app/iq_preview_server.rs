//! Usage: Short-lived, loopback-only HTML previews for IQ-test artifacts.

use crate::shared::error::{AppError, AppResult};
use crate::shared::mutex_ext::MutexExt;
use axum::extract::{Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;

const MAX_ENTRIES: usize = 32;
const PREVIEW_TTL: Duration = Duration::from_secs(5 * 60);
const CAPTURE_TTL: Duration = Duration::from_secs(30);
const CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self' http://tauri.localhost https://tauri.localhost tauri://localhost http://localhost:1420; frame-src 'none'; worker-src 'none'; object-src 'none'";

#[derive(Clone, Default)]
pub(crate) struct IqPreviewServer {
    shared: Arc<PreviewState>,
}

#[derive(Default)]
struct PreviewState {
    entries: Mutex<HashMap<String, PreviewEntry>>,
    base_url: OnceLock<String>,
    started: AsyncMutex<()>,
}

struct PreviewEntry {
    document: String,
    inserted_at: Instant,
    ttl: Duration,
}

impl IqPreviewServer {
    pub(crate) async fn start(&self) -> AppResult<()> {
        let _start = self.shared.started.lock().await;
        if self.shared.base_url.get().is_some() {
            return Ok(());
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|error| {
                AppError::new("IQ_PREVIEW_ERROR", format!("回环预览服务启动失败：{error}"))
            })?;
        let port = listener
            .local_addr()
            .map_err(|error| {
                AppError::new("IQ_PREVIEW_ERROR", format!("回环预览服务地址无效：{error}"))
            })?
            .port();
        self.shared
            .base_url
            .set(format!("http://127.0.0.1:{port}"))
            .expect("preview start is serialized");
        let app = Router::new()
            .route("/render/:token", get(render))
            .with_state(self.clone());
        tauri::async_runtime::spawn(async move {
            if let Err(error) = axum::serve(listener, app).await {
                tracing::error!("IQ preview server stopped: {error}");
            }
        });
        Ok(())
    }

    pub(crate) fn register_preview(&self, html: &str) -> AppResult<String> {
        let token = crate::shared::uuid::new_uuid_v4();
        let document = inject_diagnostics(&wrap_document(html), &token, true);
        self.register(token, document, PREVIEW_TTL)
    }

    pub(crate) fn register_capture(
        &self,
        html: &str,
        capture_token: &str,
        max_frames: u8,
        frame_interval_ms: u32,
    ) -> AppResult<String> {
        let token = crate::shared::uuid::new_uuid_v4();
        let document = append_capture_harness(
            &inject_diagnostics(&wrap_document(html), capture_token, false),
            capture_token,
            max_frames.min(2),
            frame_interval_ms,
        );
        self.register(token, document, CAPTURE_TTL)
    }

    fn register(&self, token: String, document: String, ttl: Duration) -> AppResult<String> {
        let base_url = self
            .shared
            .base_url
            .get()
            .ok_or_else(|| AppError::new("IQ_PREVIEW_ERROR", "回环预览服务尚未启动"))?;
        let mut entries = self.shared.entries.lock_or_recover();
        entries.retain(|_, entry| entry.inserted_at.elapsed() < entry.ttl);
        if entries.len() >= MAX_ENTRIES {
            let oldest = entries
                .iter()
                .min_by_key(|(_, entry)| entry.inserted_at)
                .map(|(token, _)| token.clone())
                .expect("non-empty preview table at capacity");
            entries.remove(&oldest);
        }
        entries.insert(
            token.clone(),
            PreviewEntry {
                document,
                inserted_at: Instant::now(),
                ttl,
            },
        );
        Ok(format!("{base_url}/render/{token}"))
    }
}

fn inject_diagnostics(document: &str, token: &str, preview: bool) -> String {
    let token = serde_json::to_string(token).expect("diagnostic token serializes as JSON string");
    let script = format!(
        r#"<script>(() => {{
window.__aioIqRuntimeErrors = [];
const token = {token}, preview = {preview};
const report = (kind, raw) => {{ if (window.__aioIqRuntimeErrors.length >= 5) return; const message = String(raw || kind).slice(0, 240); window.__aioIqRuntimeErrors.push(message); if (preview) parent.postMessage({{type:"aio-iq-preview-diag", token, kind:"error", message}}, "*"); }};
addEventListener("error", event => report("error", event.message));
addEventListener("unhandledrejection", event => report("unhandledrejection", event.reason));
if (preview) addEventListener("load", () => parent.postMessage({{type:"aio-iq-preview-diag", token, kind:"ready", message:""}}, "*"), {{once:true}});
}})();</script>"#
    );
    let lower = document.to_ascii_lowercase();
    let mut index = 0;
    let mut found_head = false;
    for tag in ["<!doctype", "<html", "<head"] {
        let rest = lower[index..].trim_start();
        if let Some(end) = rest
            .strip_prefix(tag)
            .filter(|tail| tail.starts_with('>') || tail.starts_with(char::is_whitespace))
            .and_then(|tail| tail.find('>'))
        {
            index = lower.len() - rest.len() + tag.len() + end + 1;
            found_head = tag == "<head";
        }
    }
    if found_head {
        format!("{}{script}{}", &document[..index], &document[index..])
    } else {
        format!(
            "{}<head>{script}</head>{}",
            &document[..index],
            &document[index..]
        )
    }
}

async fn render(State(server): State<IqPreviewServer>, Path(token): Path<String>) -> Response {
    let document = {
        let mut entries = server.shared.entries.lock_or_recover();
        entries.retain(|_, entry| entry.inserted_at.elapsed() < entry.ttl);
        entries.get(&token).map(|entry| entry.document.clone())
    };
    let Some(document) = document else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut response = Html(document).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    response
        .headers_mut()
        .insert("content-security-policy", HeaderValue::from_static(CSP));
    response.headers_mut().insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn wrap_document(html: &str) -> String {
    let trimmed = html.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("<!doctype html") {
        return trimmed.to_owned();
    }
    if lower.starts_with("<html") {
        return format!("<!doctype html>{trimmed}");
    }
    let content = if lower.starts_with("<svg") {
        format!("<main class=\"iq-preview-canvas\">{trimmed}</main>")
    } else {
        html.to_owned()
    };
    format!("<!doctype html><html><head><meta charset=\"utf-8\"><style>html,body{{margin:0;width:100%;height:100%;overflow:hidden;background:#fff}}.iq-preview-canvas{{display:grid;place-items:center;width:100vw;height:100vh}}.iq-preview-canvas svg{{width:min(100vw,100vh);height:min(100vw,100vh);max-width:100%;max-height:100%}}</style></head><body>{content}</body></html>")
}

fn append_capture_harness(
    document: &str,
    capture_token: &str,
    max_frames: u8,
    frame_interval_ms: u32,
) -> String {
    let token =
        serde_json::to_string(capture_token).expect("capture token serializes as JSON string");
    let script = format!(
        "<script>({CAPTURE_HARNESS})({token}, {max_frames}, {frame_interval_ms});</script>"
    );
    let lower = document.to_ascii_lowercase();
    if let Some(index) = lower.rfind("</body>") {
        format!("{}{script}{}", &document[..index], &document[index..])
    } else {
        format!("{document}{script}")
    }
}

const CAPTURE_HARNESS: &str = r#"(token, maxFrames, interval) => {
    const frames = [];
    let sent = false;
    function submit(ok, reason) {
        if (sent) return;
        sent = true;
        window.parent.postMessage({
            type: "aio-iq-capture",
            token, ok, frames: ok ? frames : [], reason,
            runtimeErrors: window.__aioIqRuntimeErrors || [],
        }, "*");
    }
    async function capture() {
        const svg = document.querySelector("svg");
        const canvas = document.querySelector("canvas");
        const foreign = document.querySelector("foreignObject");
        const target = svg || canvas || foreign;
        if (!target) throw Error("未找到可截帧元素");
        const rect = target.getBoundingClientRect();
        const width = rect.width || (target === canvas ? canvas.width : 640);
        const height = rect.height || (target === canvas ? canvas.height : 480);
        const scale = Math.min(1, 640 / width, 480 / height);
        const png = document.createElement("canvas");
        png.width = Math.max(1, Math.round(width * scale));
        png.height = Math.max(1, Math.round(height * scale));
        const ctx = png.getContext("2d");
        if (target === canvas) {
            ctx.drawImage(target, 0, 0, png.width, png.height);
        } else {
            const copy = target.cloneNode(true);
            const originals = [target, ...target.querySelectorAll("*")];
            const copies = [copy, ...copy.querySelectorAll("*")];
            const properties = [
                "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity",
                "opacity", "display", "visibility", "transform", "transform-origin",
                "font-family", "font-size", "font-weight", "color",
            ];
            for (let i = 0; i < originals.length; i++) {
                const style = getComputedStyle(originals[i]);
                for (const property of properties) {
                    copies[i].style?.setProperty(property, style.getPropertyValue(property));
                }
                copies[i].style?.setProperty("animation", "none");
            }
            const root = svg ? copy : document.createElementNS("http://www.w3.org/2000/svg", "svg");
            if (!svg) root.append(copy);
            root.setAttribute("width", width);
            root.setAttribute("height", height);
            const image = new Image();
            const source = new XMLSerializer().serializeToString(root);
            const url = URL.createObjectURL(new Blob([source], {type: "image/svg+xml"}));
            try {
                await new Promise((resolve, reject) => {
                    image.onload = resolve;
                    image.onerror = () => reject(Error("SVG 渲染失败"));
                    image.src = url;
                });
                ctx.drawImage(image, 0, 0, png.width, png.height);
            } finally {
                URL.revokeObjectURL(url);
            }
        }
        const pixels = ctx.getImageData(0, 0, png.width, png.height).data;
        let visible = false;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] && (pixels[i] !== 255 || pixels[i + 1] !== 255 || pixels[i + 2] !== 255)) {
                visible = true;
                break;
            }
        }
        if (!visible) throw Error("截帧为空白");
        const base64 = png.toDataURL("image/png").split(",")[1];
        if (base64.length > 256 * 1024) throw Error("截帧超过 256 KiB");
        return {mimeType: "image/png", dataBase64: base64};
    }
    async function take(index) {
        if (sent) return;
        try {
            frames[index] = await capture();
            if (frames.filter(Boolean).length === maxFrames) submit(true, null);
        } catch {
            submit(false, "截帧失败、为空白或超过限额");
        }
    }
    setTimeout(() => take(0), 150);
    if (maxFrames === 2) setTimeout(() => take(1), 150 + interval);
}"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn serves_preview_with_security_headers_and_returns_404_for_unknown_tokens() {
        let server = IqPreviewServer::default();
        server.start().await.unwrap();
        let url = server.register_preview("<svg></svg>").unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let response = client.get(&url).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        assert_eq!(response.headers()["content-security-policy"], "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self' http://tauri.localhost https://tauri.localhost tauri://localhost http://localhost:1420; frame-src 'none'; worker-src 'none'; object-src 'none'");
        assert_eq!(response.headers()["content-security-policy"], CSP);
        assert_eq!(response.headers()["x-content-type-options"], "nosniff");
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let base = url.split_once("/render/").unwrap().0;
        let unknown = client
            .get(format!("{base}/render/unknown"))
            .send()
            .await
            .unwrap();
        assert_eq!(unknown.status(), StatusCode::NOT_FOUND);
        server.shared.entries.lock_or_recover().insert(
            "expired".into(),
            PreviewEntry {
                document: "<html></html>".into(),
                inserted_at: Instant::now(),
                ttl: Duration::ZERO,
            },
        );
        let expired = client
            .get(format!("{base}/render/expired"))
            .send()
            .await
            .unwrap();
        assert_eq!(expired.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn capture_document_injects_the_supplied_token() {
        let document =
            inject_diagnostics("<html><body><svg></svg></body></html>", "job-token", false);
        let document = append_capture_harness(&document, "job-token", 2, 700);
        assert!(document.contains("job-token"));
        assert!(document.contains("aio-iq-capture"));
        assert!(document.contains("256 * 1024"));
        assert!(
            document.find("__aioIqRuntimeErrors").unwrap()
                < document.find("aio-iq-capture").unwrap()
        );
    }

    #[test]
    fn diagnostics_are_injected_before_model_scripts_and_preview_reports_errors() {
        let document = inject_diagnostics(
            "<!doctype html><html><head><script>model()</script></head><body></body></html>",
            "preview-token",
            true,
        );
        assert!(document.find("aio-iq-preview-diag").unwrap() < document.find("model()").unwrap());
        assert!(document.contains("unhandledrejection"));
        assert!(document.contains("slice(0, 240)"));
        let no_head = inject_diagnostics(
            "<!doctype html><script>model()</script><html><head></head>",
            "preview-token",
            true,
        );
        assert!(no_head.find("aio-iq-preview-diag").unwrap() < no_head.find("model()").unwrap());
        assert!(CSP.ends_with("frame-src 'none'; worker-src 'none'; object-src 'none'"));
    }
}
