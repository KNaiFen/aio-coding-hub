use std::ffi::OsString;
use std::sync::{Mutex, MutexGuard, OnceLock};

use tempfile::TempDir;

static ENV_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
const TEST_APP_DOTDIR_PREFIX: &str = ".aio-coding-hub-test-";
const TEST_HOME_DIR_ENV: &str = "AIO_CODING_HUB_TEST_HOME";

fn env_lock() -> MutexGuard<'static, ()> {
    let mutex = ENV_LOCK.get_or_init(|| Mutex::new(()));
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn test_app_dotdir_name(home: &std::path::Path) -> String {
    let suffix = home
        .file_name()
        .and_then(|value| value.to_str())
        .map(|value| {
            value
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect::<String>()
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "isolated".to_string());

    format!("{TEST_APP_DOTDIR_PREFIX}{suffix}")
}

#[derive(Default)]
struct EnvRestore {
    saved: Vec<(&'static str, Option<OsString>)>,
}

impl EnvRestore {
    fn save_once(&mut self, key: &'static str) {
        if self.saved.iter().any(|(k, _)| *k == key) {
            return;
        }
        self.saved.push((key, std::env::var_os(key)));
    }

    fn set_var(&mut self, key: &'static str, value: impl Into<OsString>) {
        self.save_once(key);
        std::env::set_var(key, value.into());
    }
}

impl Drop for EnvRestore {
    fn drop(&mut self) {
        for (key, value) in self.saved.drain(..).rev() {
            match value {
                Some(v) => std::env::set_var(key, v),
                None => std::env::remove_var(key),
            }
        }
    }
}

pub struct TestApp {
    _env: EnvRestore,
    _lock: MutexGuard<'static, ()>,
    _home: TempDir,
    #[allow(dead_code)]
    app_dotdir_name: String,
    app: tauri::App<tauri::test::MockRuntime>,
}

impl TestApp {
    pub fn new() -> Self {
        let lock = env_lock();
        let home = tempfile::tempdir().expect("tempdir");

        let mut env = EnvRestore::default();
        let home_os = home.path().as_os_str().to_os_string();
        let app_dotdir_name = test_app_dotdir_name(home.path());

        env.set_var("HOME", home_os.clone());
        env.set_var("AIO_CODING_HUB_HOME_DIR", home_os.clone());
        env.set_var(
            "XDG_STATE_HOME",
            home.path().join(".state").as_os_str().to_os_string(),
        );
        // Windows fallback env for `dirs`/tauri path resolution.
        env.set_var("USERPROFILE", home_os);
        env.set_var(TEST_HOME_DIR_ENV, home.path().as_os_str().to_os_string());

        // Ensure app data stays within the isolated HOME.
        env.set_var("AIO_CODING_HUB_DOTDIR_NAME", app_dotdir_name.as_str());

        // Flush the global settings cache so a fresh read hits the new temp dir.
        aio_coding_hub_lib::test_support::clear_settings_cache();

        let app = tauri::test::mock_app();

        Self {
            _lock: lock,
            _env: env,
            _home: home,
            app_dotdir_name,
            app,
        }
    }

    pub fn handle(&self) -> tauri::AppHandle<tauri::test::MockRuntime> {
        self.app.handle().clone()
    }

    #[allow(dead_code)]
    pub fn app_dotdir_name(&self) -> &str {
        &self.app_dotdir_name
    }
}

impl Default for TestApp {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Shared JSON assertion helpers (previously duplicated across test files)
// ---------------------------------------------------------------------------

#[allow(dead_code)]
pub fn json_str(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string()
}

#[allow(dead_code)]
pub fn json_i64(value: &serde_json::Value, key: &str) -> i64 {
    value.get(key).and_then(|v| v.as_i64()).unwrap_or_default()
}

#[allow(dead_code)]
pub fn json_bool(value: &serde_json::Value, key: &str) -> bool {
    value.get(key).and_then(|v| v.as_bool()).unwrap_or(false)
}

#[allow(dead_code)]
pub fn json_f64(value: &serde_json::Value, key: &str) -> Option<f64> {
    value.get(key).and_then(|v| v.as_f64())
}

#[allow(dead_code)]
pub fn json_u64(value: &serde_json::Value, key: &str) -> u64 {
    value.get(key).and_then(|v| v.as_u64()).unwrap_or_default()
}

#[allow(dead_code)]
pub fn json_array(value: serde_json::Value) -> Vec<serde_json::Value> {
    value.as_array().cloned().unwrap_or_default()
}
