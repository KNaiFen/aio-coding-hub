use crate::hotkeys::{canonicalize_hotkeys, HotkeysConfig};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewMode {
    Stack,
    Side,
    Providers,
    Requests,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SurfacePreset {
    Dark,
    Light,
    Hud,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FieldVisibility {
    pub head_concurrency: bool,
    pub head_cli: bool,
    pub head_cost: bool,
    pub head_tokens: bool,
    pub cap_cli: bool,
    pub cap_strip: bool,
    pub cap_speed: bool,
    pub cap_cost: bool,
    pub prov_strip: bool,
    pub prov_dual: bool,
    pub prov_iq_badge: bool,
    pub prov_meter: bool,
    pub prov_balance: bool,
    pub prov_oauth: bool,
    pub prov_circuit: bool,
    pub prov_rank: bool,
    pub req_rewrite: bool,
    pub req_compaction: bool,
    pub req_route: bool,
    pub req_speed: bool,
    pub req_cost: bool,
    pub req_folder: bool,
    pub req_tokens: bool,
}

impl Default for FieldVisibility {
    fn default() -> Self {
        Self {
            head_concurrency: true,
            head_cli: true,
            head_cost: true,
            head_tokens: true,
            cap_cli: true,
            cap_strip: true,
            cap_speed: true,
            cap_cost: true,
            prov_strip: true,
            prov_dual: true,
            prov_iq_badge: true,
            prov_meter: true,
            prov_balance: true,
            prov_oauth: true,
            prov_circuit: true,
            prov_rank: false,
            req_rewrite: true,
            req_compaction: true,
            req_route: true,
            req_speed: true,
            req_cost: true,
            req_folder: false,
            req_tokens: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub ip: String,
    pub port: u16,
    pub font_size: f64,
    pub background: String,
    pub surface: SurfacePreset,
    pub opacity: f64,
    pub always_on_top: bool,
    pub click_through: bool,
    pub locked: bool,
    pub capsule: bool,
    pub view_mode: ViewMode,
    pub reversed: bool,
    pub side_ratio: f64,
    pub scope: String,
    pub bucket_count: u16,
    pub provider_count: u16,
    pub strip_ratio_pct: u16,
    pub pin_abnormal: bool,
    pub request_count: u16,
    pub width: f64,
    pub height: f64,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub capsule_width: f64,
    pub capsule_height: f64,
    pub capsule_x: Option<f64>,
    pub capsule_y: Option<f64>,
    pub fields: FieldVisibility,
    pub hotkeys: HotkeysConfig,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            ip: "127.0.0.1".into(),
            port: 13799,
            font_size: 12.0,
            background: "#272B33".into(),
            surface: SurfacePreset::Dark,
            opacity: 0.76,
            always_on_top: true,
            click_through: false,
            locked: false,
            capsule: false,
            view_mode: ViewMode::Stack,
            reversed: false,
            side_ratio: 0.52,
            scope: "codex".into(),
            bucket_count: 36,
            provider_count: 4,
            strip_ratio_pct: 52,
            pin_abnormal: false,
            request_count: 5,
            width: 356.0,
            height: 540.0,
            x: None,
            y: None,
            capsule_width: 310.0,
            capsule_height: 42.0,
            capsule_x: None,
            capsule_y: None,
            fields: FieldVisibility::default(),
            hotkeys: HotkeysConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Geometry {
    pub width: f64,
    pub height: f64,
    pub x: Option<f64>,
    pub y: Option<f64>,
}

impl Config {
    pub fn validate(&self) -> Result<(), String> {
        self.ip
            .parse::<std::net::IpAddr>()
            .map_err(|_| "请输入有效 IP 地址")?;
        if self.port == 0 {
            return Err("端口必须为 1-65535".into());
        }
        if !(8.0..=32.0).contains(&self.font_size) {
            return Err("字号必须为 8-32".into());
        }
        if !(0.0..=1.0).contains(&self.opacity) {
            return Err("背景不透明度无效".into());
        }
        if self.background.len() != 7
            || !self.background.starts_with('#')
            || !self.background.as_bytes()[1..]
                .iter()
                .all(u8::is_ascii_hexdigit)
        {
            return Err("背景颜色无效".into());
        }
        if aio_observer_protocol::CliScope::parse(&self.scope).is_none() {
            return Err("CLI 范围无效".into());
        }
        if !(0.3..=0.7).contains(&self.side_ratio)
            || !matches!(self.bucket_count, 12 | 36)
            || !(1..=20).contains(&self.provider_count)
            || !(30..=62).contains(&self.strip_ratio_pct)
            || !(1..=50).contains(&self.request_count)
        {
            return Err("显示布局参数无效".into());
        }
        canonicalize_hotkeys(&self.hotkeys)?;
        if !(160.0..=8192.0).contains(&self.width)
            || !(120.0..=8192.0).contains(&self.height)
            || !(160.0..=800.0).contains(&self.capsule_width)
            || !(34.0..=120.0).contains(&self.capsule_height)
            || [self.x, self.y, self.capsule_x, self.capsule_y]
                .into_iter()
                .flatten()
                .any(|value| !value.is_finite())
        {
            return Err("窗口位置或尺寸无效".into());
        }
        Ok(())
    }

    pub fn credential(&self) -> Result<keyring::Entry, String> {
        keyring::Entry::new(
            "io.aio.float.observer",
            &format!("{}:{}", self.ip, self.port),
        )
        .map_err(|_| "无法访问系统凭据存储".into())
    }

    pub fn geometry(&self) -> Geometry {
        if self.capsule {
            Geometry {
                width: self.capsule_width,
                height: self.capsule_height,
                x: self.capsule_x,
                y: self.capsule_y,
            }
        } else {
            Geometry {
                width: self.width,
                height: self.height,
                x: self.x,
                y: self.y,
            }
        }
    }

    pub fn set_geometry(&mut self, geometry: Geometry) {
        if self.capsule {
            self.capsule_width = geometry.width.clamp(160.0, 800.0);
            self.capsule_height = geometry.height.clamp(34.0, 120.0);
            self.capsule_x = geometry.x;
            self.capsule_y = geometry.y;
        } else {
            self.width = geometry.width.clamp(160.0, 8192.0);
            self.height = geometry.height.clamp(120.0, 8192.0);
            self.x = geometry.x;
            self.y = geometry.y;
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ConfigPatch {
    pub font_size: Option<f64>,
    pub background: Option<String>,
    pub surface: Option<SurfacePreset>,
    pub opacity: Option<f64>,
    pub always_on_top: Option<bool>,
    pub click_through: Option<bool>,
    pub locked: Option<bool>,
    pub capsule: Option<bool>,
    pub view_mode: Option<ViewMode>,
    pub reversed: Option<bool>,
    pub side_ratio: Option<f64>,
    pub scope: Option<String>,
    pub bucket_count: Option<u16>,
    pub provider_count: Option<u16>,
    pub strip_ratio_pct: Option<u16>,
    pub pin_abnormal: Option<bool>,
    pub request_count: Option<u16>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    #[serde(deserialize_with = "nullable_coordinate")]
    pub x: Option<Option<f64>>,
    #[serde(deserialize_with = "nullable_coordinate")]
    pub y: Option<Option<f64>>,
    pub capsule_width: Option<f64>,
    pub capsule_height: Option<f64>,
    #[serde(deserialize_with = "nullable_coordinate")]
    pub capsule_x: Option<Option<f64>>,
    #[serde(deserialize_with = "nullable_coordinate")]
    pub capsule_y: Option<Option<f64>>,
    pub fields: Option<FieldVisibilityPatch>,
    pub hotkeys: Option<HotkeysConfigPatch>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HotkeysConfigPatch {
    #[serde(deserialize_with = "nullable_string")]
    pub toggle_visible: Option<Option<String>>,
    #[serde(deserialize_with = "nullable_string")]
    pub toggle_click_through: Option<Option<String>>,
    #[serde(deserialize_with = "nullable_string")]
    pub toggle_capsule: Option<Option<String>>,
    #[serde(deserialize_with = "nullable_string")]
    pub toggle_lock: Option<Option<String>>,
}

fn nullable_string<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(deserializer).map(Some)
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FieldVisibilityPatch {
    pub head_concurrency: Option<bool>,
    pub head_cli: Option<bool>,
    pub head_cost: Option<bool>,
    pub head_tokens: Option<bool>,
    pub cap_cli: Option<bool>,
    pub cap_strip: Option<bool>,
    pub cap_speed: Option<bool>,
    pub cap_cost: Option<bool>,
    pub prov_strip: Option<bool>,
    pub prov_dual: Option<bool>,
    pub prov_iq_badge: Option<bool>,
    pub prov_meter: Option<bool>,
    pub prov_balance: Option<bool>,
    pub prov_oauth: Option<bool>,
    pub prov_circuit: Option<bool>,
    pub prov_rank: Option<bool>,
    pub req_rewrite: Option<bool>,
    pub req_compaction: Option<bool>,
    pub req_route: Option<bool>,
    pub req_speed: Option<bool>,
    pub req_cost: Option<bool>,
    pub req_folder: Option<bool>,
    pub req_tokens: Option<bool>,
}

fn nullable_coordinate<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<f64>>, D::Error> {
    Option::<f64>::deserialize(deserializer).map(Some)
}

macro_rules! merge_supplied {
    ($target:ident, $patch:ident, $($field:ident),+ $(,)?) => {
        $(
            if let Some(value) = $patch.$field {
                $target.$field = value;
            }
        )+
    };
}

impl ConfigPatch {
    pub fn apply(self, config: &mut Config) {
        merge_supplied!(
            config,
            self,
            font_size,
            background,
            surface,
            opacity,
            always_on_top,
            click_through,
            locked,
            capsule,
            view_mode,
            reversed,
            side_ratio,
            scope,
            bucket_count,
            provider_count,
            strip_ratio_pct,
            pin_abnormal,
            request_count,
            width,
            height,
            x,
            y,
            capsule_width,
            capsule_height,
            capsule_x,
            capsule_y,
        );
        if let Some(fields) = self.fields {
            fields.apply(&mut config.fields);
        }
        if let Some(hotkeys) = self.hotkeys {
            hotkeys.apply(&mut config.hotkeys);
        }
    }
}

impl HotkeysConfigPatch {
    fn apply(self, hotkeys: &mut HotkeysConfig) {
        merge_supplied!(
            hotkeys,
            self,
            toggle_visible,
            toggle_click_through,
            toggle_capsule,
            toggle_lock,
        );
    }
}

impl FieldVisibilityPatch {
    fn apply(self, fields: &mut FieldVisibility) {
        merge_supplied!(
            fields,
            self,
            head_concurrency,
            head_cli,
            head_cost,
            head_tokens,
            cap_cli,
            cap_strip,
            cap_speed,
            cap_cost,
            prov_strip,
            prov_dual,
            prov_iq_badge,
            prov_meter,
            prov_balance,
            prov_oauth,
            prov_circuit,
            prov_rank,
            req_rewrite,
            req_compaction,
            req_route,
            req_speed,
            req_cost,
            req_folder,
            req_tokens,
        );
    }
}

fn decode(bytes: &[u8]) -> Result<Config, String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "悬浮窗配置无效")?;
    let mut config = Config::deserialize(&value).map_err(|_| "悬浮窗配置无效")?;
    if value.get("viewMode").is_none() {
        match value.get("layout").and_then(serde_json::Value::as_str) {
            Some("horizontal") => {
                config.view_mode = ViewMode::Side;
                config.side_ratio = value["horizontal"]["ratio"]
                    .as_f64()
                    .unwrap_or(0.5)
                    .clamp(0.3, 0.7);
                config.reversed = value["horizontal"]["reversed"].as_bool().unwrap_or(false);
            }
            Some("vertical") => {
                config.view_mode = ViewMode::Stack;
                config.reversed = value["vertical"]["reversed"].as_bool().unwrap_or(false);
            }
            Some("single") => config.view_mode = ViewMode::Requests,
            _ => {}
        }
        // Old releases accepted expanded windows as narrow as 120 logical pixels.
        if (120.0..160.0).contains(&config.width) {
            config.width = 160.0;
        }
    }
    config.hotkeys = canonicalize_hotkeys(&config.hotkeys)?;
    config.validate()?;
    Ok(config)
}

pub fn load(path: &Path) -> Result<Config, String> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Config::default()),
        Err(_) => return Err("无法读取悬浮窗配置".into()),
    };
    let mut bytes = Vec::new();
    file.take(16385)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取悬浮窗配置")?;
    if bytes.len() > 16384 {
        return Err("悬浮窗配置过大".into());
    }
    decode(&bytes)
}

pub fn save(path: &Path, config: &Config) -> Result<(), String> {
    config.validate()?;
    let parent = path.parent().ok_or("配置路径无效")?;
    std::fs::create_dir_all(parent).map_err(|_| "无法创建配置目录")?;
    let temporary: PathBuf = path.with_extension("tmp");
    let result = (|| {
        let bytes = serde_json::to_vec_pretty(config).map_err(|_| "无法编码悬浮窗配置")?;
        let mut file = std::fs::File::create(&temporary).map_err(|_| "无法保存悬浮窗配置")?;
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|_| "无法保存悬浮窗配置")?;
        drop(file);
        replace(&temporary, path).map_err(|_| "无法替换悬浮窗配置")
    })();
    if let Err(error) = result {
        match std::fs::remove_file(temporary) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(format!("{error}；无法清理悬浮窗临时配置")),
        }
        return Err(error.into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::rename(from, to)
}

#[cfg(windows)]
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let from: Vec<_> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<_> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe {
        MoveFileExW(
            from.as_ptr(),
            to.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_and_partial_patch_use_webview_keys() {
        let mut config = Config::default();
        let patch: ConfigPatch = serde_json::from_str(
            r#"{"capsule":true,"capsuleX":-40,"fields":{"provOauth":false},"viewMode":"side"}"#,
        )
        .unwrap();
        patch.apply(&mut config);
        let value = serde_json::to_value(&config).unwrap();
        assert_eq!(value["fields"]["provOauth"], false);
        assert!(config.fields.head_cost);
        assert_eq!(config.geometry().x, Some(-40.0));
        assert_eq!(config.width, 356.0);
        assert_eq!(config.x, None);
        assert_eq!(value["viewMode"], "side");
        assert!(value.get("token").is_none());
        assert_eq!(serde_json::from_value::<Config>(value).unwrap(), config);
        let patch: ConfigPatch = serde_json::from_str(r#"{"capsuleX":null}"#).unwrap();
        patch.apply(&mut config);
        assert_eq!(config.capsule_x, None);
        let patch: ConfigPatch = serde_json::from_str(
            r#"{"hotkeys":{"toggleVisible":"Alt+Shift+H","toggleLock":null}}"#,
        )
        .unwrap();
        patch.apply(&mut config);
        assert_eq!(
            config.hotkeys.toggle_visible.as_deref(),
            Some("Alt+Shift+H")
        );
        assert_eq!(config.hotkeys.toggle_lock, None);
    }

    #[test]
    fn legacy_layouts_migrate_without_losing_endpoint_or_geometry() {
        for (layout, mode, reversed) in [
            ("horizontal", ViewMode::Side, true),
            ("vertical", ViewMode::Stack, true),
            ("single", ViewMode::Requests, false),
        ] {
            let old = serde_json::json!({
                "ip": "192.168.1.20", "port": 14000, "width": 122,
                "layout": layout, "horizontal": { "ratio": 0.95, "reversed": true },
                "vertical": { "reversed": true }, "unknown": true
            });
            let config = decode(old.to_string().as_bytes()).unwrap();
            assert_eq!(config.view_mode, mode);
            assert_eq!(config.reversed, reversed);
            assert_eq!(config.ip, "192.168.1.20");
            assert_eq!(config.port, 14000);
            assert_eq!(config.width, 160.0);
            if mode == ViewMode::Side {
                assert_eq!(config.side_ratio, 0.7);
            }
        }
        assert_eq!(decode(b"{}").unwrap(), Config::default());
        let config = decode(br#"{"viewMode":"providers","layout":"single"}"#).unwrap();
        assert_eq!(config.view_mode, ViewMode::Providers);
    }

    #[test]
    fn invalid_config_never_replaces_saved_settings() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("aio-float-{}-{unique}", std::process::id()));
        let path = dir.join("settings.json");
        let config = Config::default();
        save(&path, &config).unwrap();
        for invalid in [
            Config {
                font_size: f64::NAN,
                ..config.clone()
            },
            Config {
                ip: "http://localhost".into(),
                ..config.clone()
            },
            Config {
                bucket_count: 18,
                ..config.clone()
            },
            Config {
                width: 159.0,
                ..config.clone()
            },
            Config {
                capsule_height: 121.0,
                ..config.clone()
            },
            Config {
                strip_ratio_pct: 63,
                ..config.clone()
            },
        ] {
            assert!(save(&path, &invalid).is_err());
        }
        assert_eq!(load(&path).unwrap(), config);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
