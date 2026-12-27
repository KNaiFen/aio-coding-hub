#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod dashboard;
mod popover;

use aio_observer_protocol::CliScope;
use aio_tui::client::ObserverClient;
use config::{Config, ConfigPatch, Geometry, SurfacePreset, ViewMode};
use dashboard::Dashboard;
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize,
    WebviewWindow, WindowEvent,
};

struct AppState {
    config: Config,
    path: PathBuf,
    dashboard: Dashboard,
    popover: popover::Popover,
    dirty_at: Option<Instant>,
    switching_mode: bool,
}

#[derive(Default)]
struct OperationGates {
    connection: tokio::sync::Mutex<()>,
    settings: tokio::sync::Mutex<()>,
}

fn lock_state(app: &AppHandle) -> Result<MutexGuard<'_, AppState>, String> {
    app.state::<Mutex<AppState>>()
        .inner()
        .lock()
        .map_err(|_| "悬浮窗状态不可用".into())
}

async fn on_main_thread<T: Send + 'static>(
    app: &AppHandle,
    action: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        // Native operations still complete if the caller closes its WebView.
        let _ = send.send(action(&handle));
    })
    .map_err(|_| "无法调度悬浮窗操作")?;
    receive.await.map_err(|_| "悬浮窗操作未完成")?
}

fn report_error(app: &AppHandle, error: String) {
    if app.emit("float-error", &error).is_err() {
        eprintln!("{error}");
    }
}

fn emit_config(app: &AppHandle, config: &Config) -> Result<(), String> {
    app.emit("float-config", config)
        .map_err(|_| "无法刷新悬浮窗配置")?;
    dashboard::emit_state(app)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    config: Config,
    has_token: bool,
    error: Option<String>,
}

#[tauri::command]
fn float_settings(app: AppHandle) -> Result<Settings, String> {
    let state = lock_state(&app)?;
    Ok(Settings {
        config: state.config.clone(),
        has_token: state.dashboard.client.is_some(),
        error: state.dashboard.error.clone(),
    })
}

#[tauri::command]
async fn float_connect(app: AppHandle, ip: String, port: u16, token: String) -> Result<(), String> {
    let gates = app.state::<OperationGates>();
    let _guard = gates.connection.lock().await;
    let config = Config {
        ip,
        port,
        ..lock_state(&app)?.config.clone()
    };
    config.validate()?;
    let credentials = config.clone();
    let token = if token.is_empty() {
        tauri::async_runtime::spawn_blocking(move || {
            credentials
                .credential()?
                .get_password()
                .map_err(|_| "请输入访问令牌".to_string())
        })
        .await
        .map_err(|_| "无法读取访问令牌")??
    } else {
        token
    };
    let client =
        ObserverClient::remote(&config.ip, config.port, &token).map_err(|_| "连接参数无效")?;
    let scope = CliScope::parse(&config.scope).expect("validated CLI scope");
    client
        .snapshot(scope, 0)
        .await
        .map_err(dashboard::connection_error)?;
    let credentials = config.clone();
    tauri::async_runtime::spawn_blocking(move || {
        credentials
            .credential()?
            .set_password(&token)
            .map_err(|_| "无法保存至系统凭据存储".to_string())
    })
    .await
    .map_err(|_| "无法保存访问令牌")??;
    on_main_thread(&app, move |app| {
        popover::hide_now(app)?;
        let next = {
            let mut state = lock_state(app)?;
            let next = Config {
                ip: config.ip,
                port: config.port,
                ..state.config.clone()
            };
            config::save(&state.path, &next)?;
            state.config = next.clone();
            state.dirty_at = None;
            state.dashboard.reconnect(client);
            next
        };
        emit_config(app, &next)
    })
    .await
}

#[tauri::command]
async fn float_update_config(app: AppHandle, patch: ConfigPatch) -> Result<Config, String> {
    on_main_thread(&app, move |app| update_config(app, patch)).await
}

#[tauri::command]
async fn float_toggle_capsule(app: AppHandle) -> Result<Config, String> {
    on_main_thread(&app, toggle_capsule).await
}

#[tauri::command]
async fn float_set_scope(app: AppHandle, scope: String) -> Result<Config, String> {
    float_update_config(
        app,
        ConfigPatch {
            scope: Some(scope),
            ..ConfigPatch::default()
        },
    )
    .await
}

#[tauri::command]
async fn float_toggle_lock(app: AppHandle) -> Result<Config, String> {
    on_main_thread(&app, toggle_lock).await
}

fn toggle_capsule(app: &AppHandle) -> Result<Config, String> {
    let capsule = !lock_state(app)?.config.capsule;
    update_config(
        app,
        ConfigPatch {
            capsule: Some(capsule),
            ..ConfigPatch::default()
        },
    )
}

fn toggle_lock(app: &AppHandle) -> Result<Config, String> {
    let locked = !lock_state(app)?.config.locked;
    update_config(
        app,
        ConfigPatch {
            locked: Some(locked),
            ..ConfigPatch::default()
        },
    )
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".into())
}

fn window_geometry(window: &WebviewWindow) -> Result<Geometry, String> {
    let scale = window.scale_factor().map_err(|_| "无法读取窗口缩放比例")?;
    let position = window.outer_position().map_err(|_| "无法读取窗口位置")?;
    let size = window.inner_size().map_err(|_| "无法读取窗口尺寸")?;
    Ok(Geometry {
        x: Some(f64::from(position.x) / scale),
        y: Some(f64::from(position.y) / scale),
        width: f64::from(size.width) / scale,
        height: f64::from(size.height) / scale,
    })
}

fn anchor_capsule(config: &mut Config, expanded: Geometry) {
    if config.capsule_x.is_none() {
        config.capsule_x = expanded
            .x
            .map(|x| x + expanded.width - config.capsule_width);
    }
    if config.capsule_y.is_none() {
        config.capsule_y = expanded.y;
    }
}

fn apply_window(
    window: &WebviewWindow,
    config: &Config,
    geometry_changed: bool,
) -> Result<(), String> {
    if geometry_changed {
        let geometry = config.geometry();
        let (min_height, max_width, max_height) = if config.capsule {
            (34.0, 800.0, 120.0)
        } else {
            (120.0, 8192.0, 8192.0)
        };
        window
            .set_max_size(None::<LogicalSize<f64>>)
            .map_err(|_| "无法重置窗口最大尺寸")?;
        window
            .set_min_size(Some(LogicalSize::new(160.0, min_height)))
            .map_err(|_| "无法设置窗口最小尺寸")?;
        window
            .set_max_size(Some(LogicalSize::new(max_width, max_height)))
            .map_err(|_| "无法设置窗口最大尺寸")?;
        window
            .set_size(LogicalSize::new(geometry.width, geometry.height))
            .map_err(|_| "无法设置窗口尺寸")?;
        if geometry.x.is_some() || geometry.y.is_some() {
            let current = window_geometry(window)?;
            let x = geometry.x.or(current.x).expect("native position has x");
            let y = geometry.y.or(current.y).expect("native position has y");
            window
                .set_position(LogicalPosition::new(x, y))
                .map_err(|_| "无法设置窗口位置")?;
        }
        restore_visible_position(window)?;
    }
    window
        .set_resizable(!config.locked && !config.capsule)
        .map_err(|_| "无法设置窗口缩放状态")?;
    window
        .set_always_on_top(config.always_on_top)
        .map_err(|_| "无法设置窗口置顶状态")?;
    window
        .set_ignore_cursor_events(config.click_through)
        .map_err(|_| "无法设置鼠标穿透")?;
    Ok(())
}

fn update_config(app: &AppHandle, patch: ConfigPatch) -> Result<Config, String> {
    let (mut previous, path) = {
        let state = lock_state(app)?;
        (state.config.clone(), state.path.clone())
    };
    let window = main_window(app)?;
    let switching = patch
        .capsule
        .is_some_and(|capsule| capsule != previous.capsule);
    if switching {
        previous.set_geometry(window_geometry(&window)?);
    }
    let mut next = previous.clone();
    patch.apply(&mut next);
    next.scope = CliScope::parse(&next.scope)
        .ok_or("CLI 范围无效")?
        .as_str()
        .into();
    if switching && next.capsule {
        anchor_capsule(&mut next, previous.geometry());
    }
    next.validate()?;
    let geometry_changed = switching || next.geometry() != previous.geometry();
    let window_changed = geometry_changed
        || next.locked != previous.locked
        || next.always_on_top != previous.always_on_top
        || next.click_through != previous.click_through;
    if geometry_changed || (next.click_through && !previous.click_through) {
        popover::hide_now(app)?;
    }
    lock_state(app)?.switching_mode = geometry_changed;
    let result = (|| {
        if window_changed {
            apply_window(&window, &next, geometry_changed)?;
        }
        config::save(&path, &next)
    })();

    if let Err(error) = result {
        let rollback = if window_changed {
            apply_window(&window, &previous, geometry_changed)
        } else {
            Ok(())
        };
        lock_state(app)?.switching_mode = false;
        return match rollback {
            Ok(()) => Err(error),
            Err(rollback) => Err(format!("{error}；无法恢复窗口：{rollback}")),
        };
    }
    {
        let mut state = lock_state(app)?;
        state.config = next.clone();
        state.switching_mode = false;
        state.dirty_at = None;
        if next.scope != previous.scope || next.bucket_count != previous.bucket_count {
            state.dashboard.invalidate();
        }
    }
    let tray = update_tray(app, &next);
    emit_config(app, &next)?;
    tray?;
    Ok(next)
}

fn restore_visible_position(window: &WebviewWindow) -> Result<(), String> {
    let position = window.outer_position().map_err(|_| "无法读取窗口位置")?;
    let size = window.outer_size().map_err(|_| "无法读取窗口尺寸")?;
    let monitors = window.available_monitors().map_err(|_| "无法读取显示器")?;
    if monitors.iter().any(|monitor| {
        let area = monitor.work_area();
        position.x >= area.position.x
            && position.y >= area.position.y
            && i64::from(position.x) + i64::from(size.width)
                <= i64::from(area.position.x) + i64::from(area.size.width)
            && i64::from(position.y) + i64::from(size.height)
                <= i64::from(area.position.y) + i64::from(area.size.height)
    }) {
        return Ok(());
    }
    let monitor = window.current_monitor().map_err(|_| "无法读取当前显示器")?;
    if let Some(monitor) = monitor.as_ref().or_else(|| monitors.first()) {
        let area = monitor.work_area();
        let width = size.width.min(area.size.width);
        let height = size.height.min(area.size.height);
        if (width, height) != (size.width, size.height) {
            window
                .set_size(PhysicalSize::new(width, height))
                .map_err(|_| "无法恢复窗口尺寸")?;
        }
        let x = position.x.clamp(
            area.position.x,
            area.position
                .x
                .saturating_add((area.size.width - width) as i32),
        );
        let y = position.y.clamp(
            area.position.y,
            area.position
                .y
                .saturating_add((area.size.height - height) as i32),
        );
        window
            .set_position(PhysicalPosition::new(x, y))
            .map_err(|_| "无法恢复窗口位置")?;
    }
    Ok(())
}

fn show_main(app: &AppHandle, interactive: bool) -> Result<(), String> {
    if interactive && lock_state(app)?.config.click_through {
        update_config(
            app,
            ConfigPatch {
                click_through: Some(false),
                ..ConfigPatch::default()
            },
        )?;
    }
    let window = main_window(app)?;
    restore_visible_position(&window)?;
    if window.is_minimized().map_err(|_| "无法读取窗口状态")? {
        window.unminimize().map_err(|_| "无法还原窗口")?;
    }
    window.show().map_err(|_| "无法显示窗口")?;
    if interactive {
        window.set_focus().map_err(|_| "无法聚焦窗口")?;
    }
    {
        let mut state = lock_state(app)?;
        if state.dashboard.visible {
            state.dashboard.invalidate();
        } else {
            state.dashboard.set_visible(true);
        }
    }
    dashboard::emit_state(app)
}

fn hide_main(app: &AppHandle) -> Result<(), String> {
    popover::hide_now(app)?;
    main_window(app)?.hide().map_err(|_| "无法隐藏窗口")?;
    lock_state(app)?.dashboard.set_visible(false);
    Ok(())
}

#[tauri::command]
async fn float_open_settings(app: AppHandle) -> Result<(), String> {
    let gates = app.state::<OperationGates>();
    let _guard = gates.settings.lock().await;
    let window = if let Some(window) = app.get_webview_window("settings") {
        window
    } else {
        // Creating WebViews in synchronous callbacks can deadlock on Windows.
        tauri::WebviewWindowBuilder::new(
            &app,
            "settings",
            tauri::WebviewUrl::App("settings.html".into()),
        )
        .title("AIO Float 设置")
        .inner_size(540.0, 620.0)
        .min_inner_size(380.0, 460.0)
        .always_on_top(true)
        .skip_taskbar(cfg!(target_os = "windows"))
        .center()
        .visible(false)
        .build()
        .map_err(|_| "无法创建设置窗口")?
    };
    window.show().map_err(|_| "无法显示设置")?;
    window.set_focus().map_err(|_| "无法聚焦设置".into())
}

fn menu(app: &AppHandle, config: &Config) -> tauri::Result<Menu<tauri::Wry>> {
    let check = |id: &str, text: &str, checked| {
        CheckMenuItem::with_id(app, id, text, true, checked, None::<&str>)
    };
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let scope = Submenu::with_items(
        app,
        "CLI 范围",
        true,
        &[
            &check("codex", "Codex", config.scope == "codex")?,
            &check("claude", "Claude", config.scope == "claude")?,
            &check("grok", "Grok", config.scope == "grok")?,
            &check("gemini", "Gemini", config.scope == "gemini")?,
            &check("all", "全部", config.scope == "all")?,
        ],
    )?;
    let views = Submenu::with_items(
        app,
        "显示布局",
        true,
        &[
            &check("stack", "上下排列", config.view_mode == ViewMode::Stack)?,
            &check("side", "左右排列", config.view_mode == ViewMode::Side)?,
            &check(
                "providers",
                "仅供应商",
                config.view_mode == ViewMode::Providers,
            )?,
            &check("requests", "仅请求", config.view_mode == ViewMode::Requests)?,
            &MenuItem::with_id(
                app,
                "swap",
                "互换位置",
                matches!(config.view_mode, ViewMode::Stack | ViewMode::Side),
                None::<&str>,
            )?,
        ],
    )?;
    let surfaces = Submenu::with_items(
        app,
        "通透材质",
        true,
        &[
            &check("dark", "深色", config.surface == SurfacePreset::Dark)?,
            &check("light", "浅色", config.surface == SurfacePreset::Light)?,
            &check("hud", "HUD", config.surface == SurfacePreset::Hud)?,
        ],
    )?;
    Menu::with_items(
        app,
        &[
            &scope,
            &views,
            &surfaces,
            &item("capsule", "切换胶囊 / 展开形态")?,
            &check("lock", "锁定窗口 (l)", config.locked)?,
            &check("top", "始终置顶", config.always_on_top)?,
            &check("through", "鼠标穿透", config.click_through)?,
            &item("settings", "打开设置菜单…")?,
            &item("show", "显示窗口 / 取消穿透")?,
            &item("hide", "隐藏悬浮窗")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "退出 AIO Float")?,
        ],
    )
}

#[tauri::command]
async fn float_menu(app: AppHandle) -> Result<(), String> {
    on_main_thread(&app, |app| {
        popover::hide_now(app)?;
        let config = lock_state(app)?.config.clone();
        let menu = menu(app, &config).map_err(|_| "无法创建菜单")?;
        main_window(app)?
            .popup_menu(&menu)
            .map_err(|_| "无法显示菜单".into())
    })
    .await
}

fn run_menu(app: &AppHandle, id: &str) -> Result<(), String> {
    popover::hide_now(app)?;
    match id {
        "quit" => app.exit(0),
        "show" => show_main(app, true)?,
        "hide" => hide_main(app)?,
        "settings" => open_settings_in_background(app.clone()),
        "capsule" => {
            toggle_capsule(app)?;
        }
        "lock" => {
            toggle_lock(app)?;
        }
        _ => {
            let config = lock_state(app)?.config.clone();
            let mut patch = ConfigPatch::default();
            match id {
                "codex" | "claude" | "grok" | "gemini" | "all" => patch.scope = Some(id.into()),
                "stack" => patch.view_mode = Some(ViewMode::Stack),
                "side" => patch.view_mode = Some(ViewMode::Side),
                "providers" => patch.view_mode = Some(ViewMode::Providers),
                "requests" => patch.view_mode = Some(ViewMode::Requests),
                "swap" => patch.reversed = Some(!config.reversed),
                "dark" => patch.surface = Some(SurfacePreset::Dark),
                "light" => patch.surface = Some(SurfacePreset::Light),
                "hud" => patch.surface = Some(SurfacePreset::Hud),
                "top" => patch.always_on_top = Some(!config.always_on_top),
                "through" => patch.click_through = Some(!config.click_through),
                _ => return Ok(()),
            }
            if let Err(error) = update_config(app, patch) {
                let current = lock_state(app)?.config.clone();
                update_tray(app, &current)?;
                return Err(error);
            }
        }
    }
    Ok(())
}

fn open_settings_in_background(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Err(error) = float_open_settings(app.clone()).await {
            report_error(&app, error);
        }
    });
}

fn update_tray(app: &AppHandle, config: &Config) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("float") {
        tray.set_menu(Some(menu(app, config).map_err(|_| "无法更新菜单")?))
            .map_err(|_| "无法更新菜单")?;
    }
    Ok(())
}

fn record_geometry(app: &AppHandle) -> Result<(), String> {
    popover::hide_now(app)?;
    if lock_state(app)?.switching_mode {
        return Ok(());
    }
    let window = main_window(app)?;
    if window.is_minimized().map_err(|_| "无法读取窗口状态")? {
        return Ok(());
    }
    let geometry = window_geometry(&window)?;
    let mut state = lock_state(app)?;
    if geometry.width > 0.0 && geometry.height > 0.0 && !state.switching_mode {
        let before = state.config.geometry();
        state.config.set_geometry(geometry);
        if before != state.config.geometry() {
            state.dirty_at = Some(Instant::now());
        }
    }
    Ok(())
}

fn maintain_window(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut topology = Vec::new();
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let result = on_main_thread(&app, move |app| {
                let window = main_window(app)?;
                let visible = window.is_visible().map_err(|_| "无法读取窗口状态")?
                    && !window.is_minimized().map_err(|_| "无法读取窗口状态")?;
                if !visible && lock_state(app)?.dashboard.visible {
                    popover::hide_now(app)?;
                }
                lock_state(app)?.dashboard.set_visible(visible);
                let monitors = window.available_monitors().map_err(|_| "无法读取显示器")?;
                let current = monitors
                    .iter()
                    .map(|monitor| {
                        let area = monitor.work_area();
                        (
                            area.position.x,
                            area.position.y,
                            area.size.width,
                            area.size.height,
                            monitor.scale_factor().to_bits(),
                        )
                    })
                    .collect::<Vec<_>>();
                if topology != current && visible {
                    restore_visible_position(&window)?;
                }
                let mut state = lock_state(app)?;
                if state
                    .dirty_at
                    .is_some_and(|at| at.elapsed() >= Duration::from_millis(300))
                {
                    state.dirty_at = None;
                    config::save(&state.path, &state.config)?;
                }
                Ok(current)
            })
            .await;
            topology = match result {
                Ok(topology) => topology,
                Err(error) => {
                    report_error(&app, error);
                    Vec::new()
                }
            };
        }
    });
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = on_main_thread(&app, |app| show_main(app, true)).await {
                    report_error(&app, error);
                }
            });
        }))
        .manage(OperationGates::default())
        .invoke_handler(tauri::generate_handler![
            dashboard::float_state,
            float_settings,
            float_connect,
            float_update_config,
            float_toggle_capsule,
            float_set_scope,
            float_toggle_lock,
            float_menu,
            float_open_settings,
            dashboard::float_probe_provider,
            dashboard::float_test_iq_provider,
            popover::float_popover_show,
            popover::float_popover_resize,
            popover::float_popover_hide,
            popover::float_popover_pin,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let path = app.path().app_config_dir()?.join("settings.json");
            let (config, error) = match config::load(&path) {
                Ok(config) => (config, None),
                Err(error) => (Config::default(), Some(error)),
            };
            let client = config
                .credential()
                .ok()
                .and_then(|entry| entry.get_password().ok())
                .and_then(|token| ObserverClient::remote(&config.ip, config.port, &token).ok());
            let needs_settings = client.is_none();
            app.manage(Mutex::new(AppState {
                config: config.clone(),
                path,
                dashboard: Dashboard::new(client, error),
                popover: popover::Popover::default(),
                dirty_at: None,
                switching_mode: false,
            }));
            let handle = app.handle();
            popover::setup(handle)?;
            let window = main_window(handle)?;
            #[cfg(target_os = "windows")]
            window.set_skip_taskbar(true)?;
            let mut tray = TrayIconBuilder::with_id("float")
                .tooltip("AIO Float")
                .menu(&menu(handle, &config)?)
                .show_menu_on_left_click(true);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            apply_window(&window, &config, true)?;
            show_main(handle, false)?;
            let event_app = handle.clone();
            window.on_window_event(move |event| {
                let result = match event {
                    WindowEvent::Moved(_)
                    | WindowEvent::Resized(_)
                    | WindowEvent::ScaleFactorChanged { .. } => record_geometry(&event_app),
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        hide_main(&event_app)
                    }
                    _ => Ok(()),
                };
                if let Err(error) = result {
                    report_error(&event_app, error);
                }
            });
            dashboard::start_polling(handle.clone())?;
            maintain_window(handle.clone());
            if needs_settings {
                open_settings_in_background(handle.clone());
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            if let Err(error) = run_menu(app, event.id.as_ref()) {
                report_error(app, error);
            }
        })
        .build(tauri::generate_context!())
        .expect("AIO Float startup failed")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let result =
                    lock_state(app).and_then(|state| config::save(&state.path, &state.config));
                if let Err(error) = result {
                    report_error(app, error);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_capsule_preserves_right_edge_and_never_replaces_saved_axis() {
        let mut config = Config {
            capsule: true,
            capsule_y: Some(-17.0),
            ..Config::default()
        };
        let expanded = Geometry {
            width: 356.0,
            height: 540.0,
            x: Some(-500.0),
            y: Some(20.0),
        };
        anchor_capsule(&mut config, expanded);
        assert_eq!(config.capsule_x, Some(-454.0));
        assert_eq!(config.capsule_y, Some(-17.0));
        assert_eq!(config.x, None);
    }
}
