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
const CAPTURE_TTL: Duration = Duration::from_secs(60);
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
            max_frames.clamp(1, 8),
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

const CAPTURE_CLOCK_PRELUDE: &str = r##"try {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
} catch {}
if (typeof window.matchMedia === "function") {
    const origMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (q) => {
        const s = String(q || "");
        if (s.includes("prefers-reduced-motion") && s.includes("reduce")) {
            return {
                matches: false,
                media: s,
                onchange: null,
                addListener() {},
                removeListener() {},
                addEventListener() {},
                removeEventListener() {},
                dispatchEvent() { return false; },
            };
        }
        return origMatchMedia(q);
    };
}
const nativePerfNow = typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now.bind(performance)
    : () => Date.now();
const nativeDateNow = Date.now.bind(Date);
const nativeSetTimeout = window.setTimeout.bind(window);
const nativeClearTimeout = window.clearTimeout.bind(window);
let virtualNow = Math.max(1000, nativePerfNow());
const baseVirtualNow = virtualNow;
const baseDateNow = nativeDateNow();
try {
    performance.now = () => virtualNow;
} catch {
    try {
        Object.defineProperty(performance, "now", { configurable: true, value: () => virtualNow });
    } catch {}
}
try {
    Date.now = () => Math.round(baseDateNow + (virtualNow - baseVirtualNow));
} catch {}
let nextRafId = 1;
const rafQueue = new Map();
const cancelledRaf = new Set();
window.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    if (typeof cb === "function") rafQueue.set(id, cb);
    return id;
};
window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
    cancelledRaf.add(id);
};
let nextTimerId = 1;
const virtualTimers = new Map();
window.setTimeout = (fn, delay = 0, ...args) => {
    const id = nextTimerId++;
    if (typeof fn === "function") {
        const ms = Math.max(0, Number(delay) || 0);
        virtualTimers.set(id, { fn, args, due: virtualNow + ms, interval: null });
    }
    return id;
};
window.clearTimeout = (id) => { virtualTimers.delete(id); };
window.setInterval = (fn, delay = 16, ...args) => {
    const id = nextTimerId++;
    if (typeof fn === "function") {
        const ms = Math.max(16, Number(delay) || 16);
        virtualTimers.set(id, { fn, args, due: virtualNow + ms, interval: ms });
    }
    return id;
};
window.clearInterval = (id) => { virtualTimers.delete(id); };
function syncDomAnimations(elapsedMs) {
    if (document.documentElement) {
        void document.documentElement.offsetHeight;
    }
    if (typeof document.getAnimations === "function") {
        for (const anim of document.getAnimations()) {
            try {
                anim.pause();
                anim.currentTime = elapsedMs;
            } catch {}
        }
    }
    for (const svgEl of document.querySelectorAll("svg")) {
        try {
            if (
                typeof svgEl.pauseAnimations === "function" &&
                typeof svgEl.setCurrentTime === "function"
            ) {
                svgEl.pauseAnimations();
                svgEl.setCurrentTime(elapsedMs / 1000);
            }
        } catch {}
    }
}
function advanceClock(deltaMs, stepMs = 16) {
    let remaining = Math.max(0, Number(deltaMs) || 0);
    const step = Math.max(4, Math.min(32, Number(stepMs) || 16));
    while (remaining > 0) {
        const dt = Math.min(step, remaining);
        virtualNow += dt;
        remaining -= dt;
        cancelledRaf.clear();
        const batch = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [id, cb] of batch) {
            if (cancelledRaf.has(id)) continue;
            try {
                cb(virtualNow);
            } catch (err) {
                report("error", err && err.message ? err.message : String(err));
            }
        }
        let fired = 0;
        while (fired < 64) {
            let nextEntry = null;
            for (const [id, entry] of virtualTimers.entries()) {
                if (entry.due <= virtualNow && (!nextEntry || entry.due < nextEntry[1].due)) {
                    nextEntry = [id, entry];
                }
            }
            if (!nextEntry) break;
            const [id, entry] = nextEntry;
            if (entry.interval !== null) {
                entry.due += entry.interval;
            } else {
                virtualTimers.delete(id);
            }
            fired += 1;
            try {
                entry.fn(...entry.args);
            } catch (err) {
                report("error", err && err.message ? err.message : String(err));
            }
        }
    }
    syncDomAnimations(Math.max(0, virtualNow - baseVirtualNow));
}
function yieldFrame() {
    return new Promise((resolve) => {
        if (typeof MessageChannel !== "undefined") {
            const ch = new MessageChannel();
            ch.port1.onmessage = () => resolve();
            ch.port2.postMessage(null);
        } else {
            nativeSetTimeout(resolve, 0);
        }
    });
}
window.__aioIqClock = {
    now: () => virtualNow,
    elapsed: () => Math.max(0, virtualNow - baseVirtualNow),
    advance: advanceClock,
    syncDomAnimations,
    yieldFrame,
    nativeSetTimeout,
    nativeClearTimeout,
};"##;

const PREVIEW_RESIZE_SCRIPT: &str = r##"let lastReportedWidth = 0;
let lastReportedHeight = 0;
const measureHeight = (allowScrollFallback) => {
    const body = document.body;
    if (!body) return 0;
    let minTop = Infinity, maxBottom = -Infinity;
    for (const el of body.children) {
        const tag = el.tagName ? el.tagName.toLowerCase() : "";
        if (tag === "script" || tag === "style" || tag === "link" || tag === "meta") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) continue;
        if (rect.top < minTop) minTop = rect.top;
        if (rect.bottom > maxBottom) maxBottom = rect.bottom;
    }
    const cs = getComputedStyle(body);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const marginY = (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
    const span = maxBottom > minTop ? (maxBottom - minTop) + padY + marginY : 0;
    const docH = Math.max(
        document.documentElement ? document.documentElement.scrollHeight : 0,
        body.scrollHeight || 0
    );
    const vpH = window.innerHeight || 0;
    const raw = span > 0
        ? Math.max(span, allowScrollFallback && docH > vpH + 2 ? docH : 0)
        : docH;
    return Math.ceil(raw);
};
const reportHeight = (force, allowScrollFallback) => {
    const width = Math.round(window.innerWidth || 0);
    if (!force && lastReportedWidth > 0 && Math.abs(width - lastReportedWidth) < 2) return;
    const height = measureHeight(allowScrollFallback);
    if (!Number.isFinite(height) || height <= 0) return;
    lastReportedWidth = width;
    if (Math.abs(height - lastReportedHeight) < 2) return;
    lastReportedHeight = height;
    parent.postMessage({type:"aio-iq-preview-diag", token, kind:"resize", height}, "*");
};
addEventListener("load", () => {
    parent.postMessage({type:"aio-iq-preview-diag", token, kind:"ready", message:""}, "*");
    reportHeight(true, true);
    setTimeout(() => reportHeight(true, false), 120);
}, {once:true});
addEventListener("resize", () => reportHeight(false, false));"##;

fn inject_diagnostics(document: &str, token: &str, preview: bool) -> String {
    let token = serde_json::to_string(token).expect("diagnostic token serializes as JSON string");
    let capture_prelude = if preview { "" } else { CAPTURE_CLOCK_PRELUDE };
    let preview_lifecycle = if preview { PREVIEW_RESIZE_SCRIPT } else { "" };
    let script = format!(
        r#"<script>(() => {{
window.__aioIqRuntimeErrors = [];
const token = {token}, preview = {preview};
const report = (kind, raw) => {{ if (window.__aioIqRuntimeErrors.length >= 5) return; const message = String(raw || kind).slice(0, 240); window.__aioIqRuntimeErrors.push(message); if (preview) parent.postMessage({{type:"aio-iq-preview-diag", token, kind:"error", message}}, "*"); }};
{capture_prelude}
addEventListener("error", event => report("error", event.message));
addEventListener("unhandledrejection", event => report("unhandledrejection", event.reason));
{preview_lifecycle}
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

const CAPTURE_HARNESS: &str = r##"(token, maxFrames, interval) => {
    const TARGET_W = 800;
    const TARGET_H = 500;
    const FRAME_MAX_B64 = 384 * 1024;
    const SHEET_MAX_B64 = 480 * 1024;
    const SKIP_TAGS = new Set([
        "defs", "symbol", "clippath", "mask", "pattern", "marker",
        "lineargradient", "radialgradient", "filter", "style", "title", "desc",
    ]);
    let sent = false;
    function submit(ok, frames, contactSheet, avgMotionPercent, reason) {
        if (sent) return;
        sent = true;
        window.parent.postMessage({
            type: "aio-iq-capture",
            token,
            ok,
            frames: ok ? frames : [],
            contactSheet: ok ? contactSheet : null,
            avgMotionPercent: ok ? avgMotionPercent : null,
            reason,
            runtimeErrors: window.__aioIqRuntimeErrors || [],
        }, "*");
    }
    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
    function resolvePageBackground() {
        const candidates = [
            document.body && getComputedStyle(document.body).backgroundColor,
            document.documentElement && getComputedStyle(document.documentElement).backgroundColor,
        ];
        for (const bg of candidates) {
            if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") return bg;
        }
        return "#ffffff";
    }
    function collectDocumentStyles() {
        let css = "";
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules) {
                    if (
                        typeof CSSMediaRule !== "undefined" &&
                        rule instanceof CSSMediaRule &&
                        String(rule.conditionText || "").includes("prefers-reduced-motion")
                    ) {
                        continue;
                    }
                    css += rule.cssText + "\n";
                }
            } catch {}
        }
        return css;
    }
    function fillRoundedRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
        ctx.fill();
    }
    function encodeAdaptiveJpeg(canvas, qualities, maxLen) {
        for (const quality of qualities) {
            const dataUrl = canvas.toDataURL("image/jpeg", quality);
            const base64 = dataUrl.split(",")[1] || "";
            if (base64.length > 0 && base64.length <= maxLen) {
                return { mimeType: "image/jpeg", dataBase64: base64 };
            }
        }
        throw Error("截帧超过限额");
    }
    function syncAnimatedStyles(origEl, copyEl, rootSvg, injectedStyleEl) {
        const tag = origEl.tagName ? origEl.tagName.toLowerCase() : "";
        if (origEl !== rootSvg && SKIP_TAGS.has(tag)) return;
        const cs = getComputedStyle(origEl);
        if (cs.animationName && cs.animationName !== "none") {
            const animatedProps = tag === "use"
                ? ["transform", "transform-origin", "transform-box", "opacity", "stroke-dashoffset"]
                : ["transform", "transform-origin", "transform-box", "opacity", "fill", "stroke", "stroke-dashoffset"];
            for (const prop of animatedProps) {
                const value = cs.getPropertyValue(prop);
                if (value) copyEl.style?.setProperty(prop, value);
            }
            copyEl.style?.setProperty("animation", "none");
        }
        const origChildren = Array.from(origEl.children);
        const copyChildren = Array.from(copyEl.children).filter((child) => child !== injectedStyleEl);
        for (let i = 0; i < origChildren.length && i < copyChildren.length; i++) {
            syncAnimatedStyles(origChildren[i], copyChildren[i], rootSvg, injectedStyleEl);
        }
        const hasSmilTransform = origChildren.some((child) => {
            const childTag = child.tagName ? child.tagName.toLowerCase() : "";
            return childTag === "animatetransform" || childTag === "animatemotion";
        });
        if (hasSmilTransform && origEl.transform && origEl.transform.animVal) {
            try {
                const consolidated = origEl.transform.animVal.consolidate();
                if (consolidated && consolidated.matrix) {
                    const m = consolidated.matrix;
                    copyEl.setAttribute(
                        "transform",
                        `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`
                    );
                }
            } catch {}
            for (const smil of Array.from(copyEl.children)) {
                const smilTag = smil.tagName ? smil.tagName.toLowerCase() : "";
                if (smilTag === "animatetransform" || smilTag === "animatemotion") {
                    smil.remove();
                }
            }
        }
    }
    async function captureSingleFrame(label) {
        const svg = document.querySelector("svg");
        const canvasEl = document.querySelector("canvas");
        const foreign = document.querySelector("foreignObject");
        const target = svg || canvasEl || foreign;
        if (!target) throw Error("未找到可截帧元素");
        const rect = target.getBoundingClientRect();
        const svgBox = svg && svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal : null;
        const svgAttrW = svg ? parseFloat(svg.getAttribute("width") || "") : NaN;
        const svgAttrH = svg ? parseFloat(svg.getAttribute("height") || "") : NaN;
        const fallbackW = target === canvasEl
            ? canvasEl.width
            : (svgBox && svgBox.width > 0
                ? svgBox.width
                : (Number.isFinite(svgAttrW) && svgAttrW > 0 ? svgAttrW : 640));
        const fallbackH = target === canvasEl
            ? canvasEl.height
            : (svgBox && svgBox.height > 0
                ? svgBox.height
                : (Number.isFinite(svgAttrH) && svgAttrH > 0 ? svgAttrH : 480));
        const rawW = (rect.width > 0 ? rect.width : fallbackW) || 640;
        const rawH = (rect.height > 0 ? rect.height : fallbackH) || 480;
        const scale = Math.min(TARGET_W / rawW, TARGET_H / rawH, 2);
        const outCanvas = document.createElement("canvas");
        outCanvas.width = Math.max(1, Math.min(TARGET_W, Math.round(rawW * scale)));
        outCanvas.height = Math.max(1, Math.min(TARGET_H, Math.round(rawH * scale)));
        const ctx = outCanvas.getContext("2d");
        ctx.fillStyle = resolvePageBackground();
        ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
        if (target === canvasEl) {
            ctx.drawImage(target, 0, 0, outCanvas.width, outCanvas.height);
        } else {
            const copy = target.cloneNode(true);
            const root = svg ? copy : document.createElementNS("http://www.w3.org/2000/svg", "svg");
            if (!svg) root.append(copy);
            const css = collectDocumentStyles();
            let injectedStyleEl = null;
            if (css.trim()) {
                injectedStyleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
                injectedStyleEl.textContent = css;
                root.insertBefore(injectedStyleEl, root.firstChild);
            }
            if (svg) {
                syncAnimatedStyles(svg, copy, svg, injectedStyleEl);
            }
            if (!root.getAttribute("xmlns")) {
                root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            }
            if (!root.getAttribute("xmlns:xlink")) {
                root.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
            }
            if (!root.getAttribute("viewBox") && rawW > 0 && rawH > 0) {
                root.setAttribute("viewBox", `0 0 ${rawW} ${rawH}`);
            }
            root.setAttribute("width", String(outCanvas.width));
            root.setAttribute("height", String(outCanvas.height));
            const image = new Image();
            const source = new XMLSerializer().serializeToString(root);
            const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
            try {
                await new Promise((resolve, reject) => {
                    image.onload = resolve;
                    image.onerror = () => reject(Error("SVG 渲染失败"));
                    image.src = url;
                });
                ctx.drawImage(image, 0, 0, outCanvas.width, outCanvas.height);
            } finally {
                URL.revokeObjectURL(url);
            }
        }
        const pixels = ctx.getImageData(0, 0, outCanvas.width, outCanvas.height).data;
        const bgR = pixels[0] || 0;
        const bgG = pixels[1] || 0;
        const bgB = pixels[2] || 0;
        let varied = 0;
        for (let i = 0; i < pixels.length; i += 16) {
            if (
                Math.abs(pixels[i] - bgR) +
                Math.abs(pixels[i + 1] - bgG) +
                Math.abs(pixels[i + 2] - bgB) > 12
            ) {
                varied += 1;
                if (varied >= 16) break;
            }
        }
        if (varied < 16) throw Error("截帧为空白");
        if (label) {
            ctx.save();
            ctx.font = "600 13px system-ui, -apple-system, sans-serif";
            const padX = 8;
            const boxH = 22;
            const textW = ctx.measureText(label).width;
            ctx.fillStyle = "rgba(18, 24, 23, 0.78)";
            fillRoundedRect(ctx, 10, 10, textW + padX * 2, boxH, 5);
            ctx.fillStyle = "#ffffff";
            ctx.fillText(label, 10 + padX, 25);
            ctx.restore();
        }
        const encoded = encodeAdaptiveJpeg(outCanvas, [0.88, 0.78, 0.68], FRAME_MAX_B64);
        return { canvas: outCanvas, pixels, encoded };
    }
    function buildContactSheet(captured) {
        if (!captured.length) return null;
        const count = captured.length;
        const cols = count <= 4 ? 2 : count <= 6 ? 3 : 4;
        const rows = Math.ceil(count / cols);
        const sample = captured[0].canvas;
        const cellW = Math.max(240, Math.round(1200 / cols));
        const cellH = Math.max(150, Math.round((cellW * sample.height) / Math.max(1, sample.width)));
        const gap = 8;
        const sheet = document.createElement("canvas");
        sheet.width = cols * cellW + (cols + 1) * gap;
        sheet.height = rows * cellH + (rows + 1) * gap;
        const sctx = sheet.getContext("2d");
        sctx.fillStyle = "#181d1c";
        sctx.fillRect(0, 0, sheet.width, sheet.height);
        for (let i = 0; i < count; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            sctx.drawImage(
                captured[i].canvas,
                gap + col * (cellW + gap),
                gap + row * (cellH + gap),
                cellW,
                cellH
            );
        }
        return encodeAdaptiveJpeg(sheet, [0.84, 0.74, 0.62], SHEET_MAX_B64);
    }
    function computeAverageMotion(captured) {
        if (captured.length < 2) return null;
        let ratioSum = 0;
        let pairs = 0;
        for (let i = 1; i < captured.length; i++) {
            const a = captured[i - 1].pixels;
            const b = captured[i].pixels;
            const len = Math.min(a.length, b.length);
            let diff = 0;
            let sampled = 0;
            for (let p = 0; p < len; p += 16) {
                sampled += 1;
                if (
                    Math.abs(a[p] - b[p]) +
                    Math.abs(a[p + 1] - b[p + 1]) +
                    Math.abs(a[p + 2] - b[p + 2]) > 24
                ) {
                    diff += 1;
                }
            }
            if (sampled > 0) {
                ratioSum += diff / sampled;
                pairs += 1;
            }
        }
        if (pairs === 0) return null;
        return Number(((ratioSum / pairs) * 100).toFixed(2));
    }
    async function waitReady(clock) {
        if (document.readyState === "complete") return;
        await new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (!done) {
                    done = true;
                    resolve();
                }
            };
            window.addEventListener("load", finish, { once: true });
            if (clock && typeof clock.nativeSetTimeout === "function") {
                clock.nativeSetTimeout(finish, 300);
            } else {
                finish();
            }
        });
    }
    async function run() {
        const count = Math.max(1, Math.min(8, Number(maxFrames) || 6));
        const stepMs = Math.max(80, Math.min(1500, Number(interval) || 320));
        const clock = window.__aioIqClock || null;
        try {
            await waitReady(clock);
            if (clock) {
                clock.advance(16, 16);
                await clock.yieldFrame();
            } else {
                await sleep(150);
            }
            const captured = [];
            const t0 = clock ? clock.now() : performance.now();
            for (let i = 0; i < count; i++) {
                if (sent) return;
                if (i > 0) {
                    if (clock) {
                        clock.advance(stepMs, 16);
                        await clock.yieldFrame();
                    } else {
                        await sleep(stepMs);
                    }
                }
                const now = clock ? clock.now() : performance.now();
                const dt = Math.max(0, now - t0);
                const label = `Frame ${i + 1}/${count} · t=${(dt / 1000).toFixed(2)}s`;
                captured.push(await captureSingleFrame(label));
            }
            const frames = captured.map((item) => item.encoded);
            const contactSheet = buildContactSheet(captured);
            const avgMotionPercent = computeAverageMotion(captured);
            submit(true, frames, contactSheet, avgMotionPercent, null);
        } catch (error) {
            const detail = error && error.message ? String(error.message) : "截帧失败、为空白或超过限额";
            submit(false, [], null, null, detail);
        }
    }
    run();
}"##;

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
        let document = append_capture_harness(&document, "job-token", 6, 320);
        assert!(document.contains("job-token"));
        assert!(document.contains("aio-iq-capture"));
        assert!(document.contains("384 * 1024"));
        assert!(document.contains("contactSheet"));
        assert!(document.contains("avgMotionPercent"));
        assert!(document.contains("prefers-reduced-motion"));
        assert!(document.contains("__aioIqClock"));
        assert!(document.contains("MessageChannel"));
        assert!(document.contains("visibilityState"));
        assert!(document.contains("getAnimations"));
        assert!(document.contains("offsetHeight"));
        assert!(document.contains("viewBox.baseVal"));
        assert!(document.contains("setCurrentTime"));
        assert!(
            document.find("__aioIqRuntimeErrors").unwrap() < document.find("__aioIqClock").unwrap()
        );
        assert!(document.find("__aioIqClock").unwrap() < document.find("aio-iq-capture").unwrap());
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
        assert!(document.contains("kind:\"resize\""));
        let capture_doc =
            inject_diagnostics("<html><body><svg></svg></body></html>", "cap-tok", false);
        assert!(!capture_doc.contains("kind:\"resize\""));
        let no_head = inject_diagnostics(
            "<!doctype html><script>model()</script><html><head></head>",
            "preview-token",
            true,
        );
        assert!(no_head.find("aio-iq-preview-diag").unwrap() < no_head.find("model()").unwrap());
        assert!(CSP.ends_with("frame-src 'none'; worker-src 'none'; object-src 'none'"));
    }
}
