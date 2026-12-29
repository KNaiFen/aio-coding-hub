use crate::{config::SurfacePreset, dashboard::ProviderActionState, lock_state, on_main_thread};
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, time::Duration};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const LABEL: &str = "popover";
const HIDE_DELAY: Duration = Duration::from_millis(160);
const GAP: f64 = 8.0;
const INITIAL_WIDTH: f64 = 288.0;
const INITIAL_HEIGHT: f64 = 220.0;

#[derive(Default)]
pub struct Popover {
    seq: u64,
    hide_ticket: u64,
    pinned: bool,
    anchor: Option<Anchor>,
    height: Option<f64>,
}

impl Popover {
    pub fn is_visible(&self) -> bool {
        self.anchor.is_some()
    }
}

#[derive(Clone, Copy)]
struct Anchor {
    top: f64,
    height: f64,
    width: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    Left,
    Right,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Update {
    seq: u64,
    generation: u64,
    side: Side,
    surface: SurfacePreset,
    opacity: f64,
    font_size: f64,
    payload: Value,
    probe_states: HashMap<i64, ProviderActionState>,
}

#[derive(Clone, Copy)]
struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

struct Placement {
    side: Side,
    bounds: Bounds,
}

fn place(main: Bounds, work: Bounds, scale: f64, anchor: Anchor, height: f64) -> Placement {
    let width = (anchor.width * scale).clamp(1.0, work.width);
    let height = (height * scale).clamp(1.0, work.height);
    let left = main.x - GAP - width;
    let (side, x) = if left >= work.x {
        (Side::Left, left)
    } else {
        (Side::Right, main.x + main.width + GAP)
    };
    let top = (anchor.top * scale).clamp(0.0, (main.height - anchor.height * scale).max(0.0));
    Placement {
        side,
        bounds: Bounds {
            x: x.clamp(work.x, work.x + work.width - width),
            y: (main.y + top).clamp(work.y, work.y + work.height - height),
            width,
            height,
        },
    }
}

pub fn setup(app: &tauri::AppHandle) -> tauri::Result<()> {
    let builder =
        tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::App("popover.html".into()))
            .title("AIO Float 浮层")
            .inner_size(INITIAL_WIDTH, INITIAL_HEIGHT)
            .visible(false)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focusable(false)
            .focused(false);
    #[cfg(target_os = "macos")]
    let builder = builder.accept_first_mouse(true);
    builder.build()?;
    Ok(())
}

fn position(
    app: &tauri::AppHandle,
    popover: &WebviewWindow,
    anchor: Anchor,
    height: f64,
) -> Result<Side, String> {
    let main = app.get_webview_window("main").ok_or("主窗口不存在")?;
    let origin = main.inner_position().map_err(|_| "无法读取主窗口位置")?;
    let size = main.inner_size().map_err(|_| "无法读取主窗口尺寸")?;
    let monitor = main
        .current_monitor()
        .map_err(|_| "无法读取显示器")?
        .ok_or("主窗口不在显示器工作区内")?;
    let scale = main.scale_factor().map_err(|_| "无法读取显示器缩放比例")?;
    let work = monitor.work_area();
    let placement = place(
        Bounds {
            x: f64::from(origin.x),
            y: f64::from(origin.y),
            width: f64::from(size.width),
            height: f64::from(size.height),
        },
        Bounds {
            x: f64::from(work.position.x),
            y: f64::from(work.position.y),
            width: f64::from(work.size.width),
            height: f64::from(work.size.height),
        },
        scale,
        anchor,
        height,
    );
    let bounds = placement.bounds;
    let phys_w = (bounds.width.ceil() as u32).clamp(1, work.size.width.max(1));
    let phys_h = (bounds.height.ceil() as u32).clamp(1, work.size.height.max(1));
    popover
        .set_size(PhysicalSize::new(phys_w, phys_h))
        .map_err(|_| "无法调整浮层尺寸")?;
    popover
        .set_position(PhysicalPosition::new(
            bounds.x.round() as i32,
            bounds.y.round() as i32,
        ))
        .map_err(|_| "无法调整浮层位置")?;
    Ok(placement.side)
}

pub fn hide_now(app: &tauri::AppHandle) -> Result<(), String> {
    let visible = {
        let mut state = lock_state(app)?;
        let popover = &mut state.popover;
        popover.seq = popover.seq.wrapping_add(1);
        popover.hide_ticket = popover.hide_ticket.wrapping_add(1);
        popover.pinned = false;
        popover.height = None;
        popover.anchor.take().is_some()
    };
    if visible {
        let popover = app.get_webview_window(LABEL).ok_or("浮层窗口不存在")?;
        popover.hide().map_err(|_| "无法隐藏浮层")?;
        app.emit_to(LABEL, "float-popover-clear", ())
            .map_err(|_| "无法清空浮层")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn float_popover_show(
    app: tauri::AppHandle,
    anchor_top: f64,
    anchor_height: f64,
    width: f64,
    generation: u64,
    payload: Value,
) -> Result<(), String> {
    if !anchor_top.is_finite()
        || !anchor_height.is_finite()
        || anchor_height < 0.0
        || !width.is_finite()
        || width <= 0.0
    {
        return Err("浮层位置或尺寸无效".into());
    }
    let seq = {
        let mut state = lock_state(&app)?;
        if generation != state.dashboard.generation
            || !state.dashboard.connected
            || state.switching_mode
            || state.config.click_through
            || state.config.capsule
            || !state.dashboard.visible
        {
            return Ok(());
        }
        state.popover.seq = state.popover.seq.wrapping_add(1);
        state.popover.hide_ticket = state.popover.hide_ticket.wrapping_add(1);
        state.popover.seq
    };
    on_main_thread(&app, move |app| {
        let (surface, opacity, font_size, probe_states, height, visible) = {
            let state = lock_state(app)?;
            if generation != state.dashboard.generation || seq != state.popover.seq {
                return Ok(());
            }
            (
                state.config.surface,
                state.config.opacity,
                state.config.font_size,
                state.dashboard.probe_states.clone(),
                state.popover.height.unwrap_or(INITIAL_HEIGHT),
                state.popover.is_visible(),
            )
        };
        let anchor = Anchor {
            top: anchor_top,
            height: anchor_height,
            width,
        };
        let popover = app.get_webview_window(LABEL).ok_or("浮层窗口不存在")?;
        let side = position(app, &popover, anchor, height)?;
        if !visible {
            popover.show().map_err(|_| "无法显示浮层")?;
        }
        {
            let mut state = lock_state(app)?;
            state.popover.anchor = Some(anchor);
        }
        if app
            .emit_to(
                LABEL,
                "float-popover-update",
                Update {
                    seq,
                    generation,
                    side,
                    surface,
                    opacity,
                    font_size,
                    payload,
                    probe_states,
                },
            )
            .is_err()
        {
            hide_now(app)?;
            return Err("无法更新浮层".into());
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn float_popover_resize(
    app: tauri::AppHandle,
    height: f64,
    seq: u64,
) -> Result<(), String> {
    if !height.is_finite() || height <= 0.0 {
        return Err("浮层高度无效".into());
    }
    on_main_thread(&app, move |app| {
        let anchor = {
            let state = lock_state(app)?;
            if state.popover.seq == seq {
                state.popover.anchor
            } else {
                None
            }
        };
        if let Some(anchor) = anchor {
            let popover = app.get_webview_window(LABEL).ok_or("浮层窗口不存在")?;
            position(app, &popover, anchor, height)?;
            lock_state(app)?.popover.height = Some(height);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn float_popover_hide(app: tauri::AppHandle, immediate: bool) -> Result<(), String> {
    on_main_thread(&app, move |app| {
        if immediate {
            hide_now(app)
        } else {
            hide_later(app)
        }
    })
    .await
}

fn hide_later(app: &tauri::AppHandle) -> Result<(), String> {
    let ticket = {
        let mut state = lock_state(app)?;
        let popover = &mut state.popover;
        if popover.pinned {
            return Ok(());
        }
        if !popover.is_visible() {
            popover.seq = popover.seq.wrapping_add(1);
            return Ok(());
        }
        popover.hide_ticket = popover.hide_ticket.wrapping_add(1);
        popover.hide_ticket
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(HIDE_DELAY).await;
        if let Err(error) = on_main_thread(&app, move |app| {
            let should_hide = {
                let state = lock_state(app)?;
                !state.popover.pinned && state.popover.hide_ticket == ticket
            };
            if should_hide {
                hide_now(app)?;
            }
            Ok(())
        })
        .await
        {
            crate::report_error(&app, error);
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn float_popover_pin(app: tauri::AppHandle, pinned: bool) -> Result<(), String> {
    on_main_thread(&app, move |app| {
        {
            let mut state = lock_state(app)?;
            let popover = &mut state.popover;
            if popover.is_visible() {
                popover.pinned = pinned;
                if pinned {
                    popover.hide_ticket = popover.hide_ticket.wrapping_add(1);
                }
            }
        }
        if pinned {
            Ok(())
        } else {
            hide_later(app)
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORK: Bounds = Bounds {
        x: -1000.0,
        y: -20.0,
        width: 1000.0,
        height: 700.0,
    };
    const MAIN: Bounds = Bounds {
        x: -480.0,
        y: 20.0,
        width: 300.0,
        height: 500.0,
    };
    const ANCHOR: Anchor = Anchor {
        top: 50.0,
        height: 28.0,
        width: 240.0,
    };

    #[test]
    fn prefers_left_and_flips_inside_a_negative_origin_work_area() {
        let left = place(MAIN, WORK, 1.0, ANCHOR, 200.0);
        assert_eq!(left.side, Side::Left);
        assert_eq!(left.bounds.x, MAIN.x - 240.0 - GAP);
        let near_left = Bounds { x: -980.0, ..MAIN };
        let right = place(near_left, WORK, 1.0, ANCHOR, 200.0);
        assert_eq!(right.side, Side::Right);
        assert_eq!(right.bounds.x, near_left.x + near_left.width + GAP);
    }

    #[test]
    fn clamps_vertical_edges_and_scales_css_anchors_without_scaling_gap() {
        let scaled = place(MAIN, WORK, 2.0, ANCHOR, 100.0);
        assert_eq!(scaled.bounds.x, MAIN.x - 480.0 - GAP);
        assert_eq!(scaled.bounds.y, 120.0);
        assert_eq!(scaled.bounds.height, 200.0);
        let high = place(Bounds { y: -100.0, ..MAIN }, WORK, 1.0, ANCHOR, 300.0);
        let low = place(Bounds { y: 550.0, ..MAIN }, WORK, 1.0, ANCHOR, 300.0);
        assert_eq!(high.bounds.y, WORK.y);
        assert_eq!(low.bounds.y, WORK.y + WORK.height - 300.0);
    }
}
