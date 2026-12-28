use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HotkeyAction {
    ToggleVisible,
    ToggleClickThrough,
    ToggleCapsule,
    ToggleLock,
}

impl HotkeyAction {
    pub const ALL: [Self; 4] = [
        Self::ToggleVisible,
        Self::ToggleClickThrough,
        Self::ToggleCapsule,
        Self::ToggleLock,
    ];

    #[cfg(any(windows, target_os = "macos"))]
    pub const fn id(self) -> i32 {
        match self {
            Self::ToggleVisible => 1,
            Self::ToggleClickThrough => 2,
            Self::ToggleCapsule => 3,
            Self::ToggleLock => 4,
        }
    }

    #[cfg(any(windows, target_os = "macos"))]
    pub const fn from_id(id: i32) -> Option<Self> {
        match id {
            1 => Some(Self::ToggleVisible),
            2 => Some(Self::ToggleClickThrough),
            3 => Some(Self::ToggleCapsule),
            4 => Some(Self::ToggleLock),
            _ => None,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::ToggleVisible => "显示 / 隐藏悬浮窗",
            Self::ToggleClickThrough => "切换鼠标穿透",
            Self::ToggleCapsule => "切换胶囊 / 展开",
            Self::ToggleLock => "锁定 / 解锁窗口",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HotkeysConfig {
    pub toggle_visible: Option<String>,
    pub toggle_click_through: Option<String>,
    pub toggle_capsule: Option<String>,
    pub toggle_lock: Option<String>,
}

impl HotkeysConfig {
    pub fn get(&self, action: HotkeyAction) -> Option<&str> {
        match action {
            HotkeyAction::ToggleVisible => self.toggle_visible.as_deref(),
            HotkeyAction::ToggleClickThrough => self.toggle_click_through.as_deref(),
            HotkeyAction::ToggleCapsule => self.toggle_capsule.as_deref(),
            HotkeyAction::ToggleLock => self.toggle_lock.as_deref(),
        }
    }

    pub fn set(&mut self, action: HotkeyAction, value: Option<String>) {
        match action {
            HotkeyAction::ToggleVisible => self.toggle_visible = value,
            HotkeyAction::ToggleClickThrough => self.toggle_click_through = value,
            HotkeyAction::ToggleCapsule => self.toggle_capsule = value,
            HotkeyAction::ToggleLock => self.toggle_lock = value,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBindingStatus {
    pub registered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeysStatus {
    pub toggle_visible: HotkeyBindingStatus,
    pub toggle_click_through: HotkeyBindingStatus,
    pub toggle_capsule: HotkeyBindingStatus,
    pub toggle_lock: HotkeyBindingStatus,
}

impl HotkeysStatus {
    pub fn set(&mut self, action: HotkeyAction, status: HotkeyBindingStatus) {
        match action {
            HotkeyAction::ToggleVisible => self.toggle_visible = status,
            HotkeyAction::ToggleClickThrough => self.toggle_click_through = status,
            HotkeyAction::ToggleCapsule => self.toggle_capsule = status,
            HotkeyAction::ToggleLock => self.toggle_lock = status,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShortcutKey {
    Letter(u8),
    Digit(u8),
    Function(u8),
    Space,
    Tab,
    Up,
    Down,
    Left,
    Right,
    Home,
    End,
    PageUp,
    PageDown,
    Insert,
    Delete,
    Minus,
    Equal,
    BracketLeft,
    BracketRight,
    Backslash,
    Semicolon,
    Quote,
    Comma,
    Period,
    Slash,
    Backquote,
}

impl ShortcutKey {
    fn is_function(self) -> bool {
        matches!(self, Self::Function(_))
    }

    fn canonical(self) -> String {
        match self {
            Self::Letter(byte) => (byte as char).to_string(),
            Self::Digit(byte) => (byte as char).to_string(),
            Self::Function(number) => format!("F{number}"),
            Self::Space => "Space".into(),
            Self::Tab => "Tab".into(),
            Self::Up => "Up".into(),
            Self::Down => "Down".into(),
            Self::Left => "Left".into(),
            Self::Right => "Right".into(),
            Self::Home => "Home".into(),
            Self::End => "End".into(),
            Self::PageUp => "PageUp".into(),
            Self::PageDown => "PageDown".into(),
            Self::Insert => "Insert".into(),
            Self::Delete => "Delete".into(),
            Self::Minus => "Minus".into(),
            Self::Equal => "Equal".into(),
            Self::BracketLeft => "BracketLeft".into(),
            Self::BracketRight => "BracketRight".into(),
            Self::Backslash => "Backslash".into(),
            Self::Semicolon => "Semicolon".into(),
            Self::Quote => "Quote".into(),
            Self::Comma => "Comma".into(),
            Self::Period => "Period".into(),
            Self::Slash => "Slash".into(),
            Self::Backquote => "Backquote".into(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParsedShortcut {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub super_key: bool,
    pub key: ShortcutKey,
}

impl ParsedShortcut {
    pub fn canonical(self) -> String {
        let mut parts = Vec::with_capacity(5);
        if self.ctrl {
            parts.push("Ctrl".to_string());
        }
        if self.alt {
            parts.push("Alt".to_string());
        }
        if self.shift {
            parts.push("Shift".to_string());
        }
        if self.super_key {
            parts.push("Super".to_string());
        }
        parts.push(self.key.canonical());
        parts.join("+")
    }

    fn has_modifier(self) -> bool {
        self.ctrl || self.alt || self.shift || self.super_key
    }
}

fn parse_key_token(token: &str) -> Option<ShortcutKey> {
    let trimmed = token.trim();
    if trimmed.len() == 1 {
        let byte = trimmed.as_bytes()[0];
        if byte.is_ascii_alphabetic() {
            return Some(ShortcutKey::Letter(byte.to_ascii_uppercase()));
        }
        if byte.is_ascii_digit() {
            return Some(ShortcutKey::Digit(byte));
        }
        return match byte {
            b'-' => Some(ShortcutKey::Minus),
            b'=' => Some(ShortcutKey::Equal),
            b'[' => Some(ShortcutKey::BracketLeft),
            b']' => Some(ShortcutKey::BracketRight),
            b'\\' => Some(ShortcutKey::Backslash),
            b';' => Some(ShortcutKey::Semicolon),
            b'\'' => Some(ShortcutKey::Quote),
            b',' => Some(ShortcutKey::Comma),
            b'.' => Some(ShortcutKey::Period),
            b'/' => Some(ShortcutKey::Slash),
            b'`' => Some(ShortcutKey::Backquote),
            _ => None,
        };
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(number) = lower
        .strip_prefix('f')
        .and_then(|rest| rest.parse::<u8>().ok())
        .filter(|number| (1..=12).contains(number))
    {
        return Some(ShortcutKey::Function(number));
    }
    match lower.as_str() {
        "space" => Some(ShortcutKey::Space),
        "tab" => Some(ShortcutKey::Tab),
        "up" | "arrowup" => Some(ShortcutKey::Up),
        "down" | "arrowdown" => Some(ShortcutKey::Down),
        "left" | "arrowleft" => Some(ShortcutKey::Left),
        "right" | "arrowright" => Some(ShortcutKey::Right),
        "home" => Some(ShortcutKey::Home),
        "end" => Some(ShortcutKey::End),
        "pageup" => Some(ShortcutKey::PageUp),
        "pagedown" => Some(ShortcutKey::PageDown),
        "insert" => Some(ShortcutKey::Insert),
        "delete" | "del" => Some(ShortcutKey::Delete),
        "minus" => Some(ShortcutKey::Minus),
        "equal" | "equals" => Some(ShortcutKey::Equal),
        "bracketleft" => Some(ShortcutKey::BracketLeft),
        "bracketright" => Some(ShortcutKey::BracketRight),
        "backslash" => Some(ShortcutKey::Backslash),
        "semicolon" => Some(ShortcutKey::Semicolon),
        "quote" => Some(ShortcutKey::Quote),
        "comma" => Some(ShortcutKey::Comma),
        "period" => Some(ShortcutKey::Period),
        "slash" => Some(ShortcutKey::Slash),
        "backquote" => Some(ShortcutKey::Backquote),
        _ => None,
    }
}

pub fn parse_shortcut(raw: &str) -> Result<ParsedShortcut, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("快捷键格式无效".into());
    }
    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut super_key = false;
    let mut key = None;

    for part in trimmed.split('+') {
        let token = part.trim();
        if token.is_empty() {
            return Err("快捷键格式无效".into());
        }
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => {
                if ctrl {
                    return Err("快捷键修饰键重复".into());
                }
                ctrl = true;
            }
            "alt" | "option" | "opt" => {
                if alt {
                    return Err("快捷键修饰键重复".into());
                }
                alt = true;
            }
            "shift" => {
                if shift {
                    return Err("快捷键修饰键重复".into());
                }
                shift = true;
            }
            "super" | "meta" | "win" | "cmd" | "command" => {
                if super_key {
                    return Err("快捷键修饰键重复".into());
                }
                super_key = true;
            }
            _ => {
                if key.is_some() {
                    return Err("快捷键只能包含一个主键".into());
                }
                key = Some(parse_key_token(token).ok_or_else(|| format!("不支持的按键：{token}"))?);
            }
        }
    }

    let key = key.ok_or_else(|| "快捷键缺少主键".to_string())?;
    let parsed = ParsedShortcut {
        ctrl,
        alt,
        shift,
        super_key,
        key,
    };
    if !parsed.has_modifier() && !key.is_function() {
        return Err("请至少搭配一个修饰键（Ctrl / Alt / Shift）".into());
    }
    if (alt && !ctrl && !shift && !super_key && key == ShortcutKey::Function(4))
        || (ctrl && alt && !shift && !super_key && key == ShortcutKey::Delete)
    {
        return Err("系统保留快捷键不可占用".into());
    }
    Ok(parsed)
}

pub fn canonicalize_hotkeys(config: &HotkeysConfig) -> Result<HotkeysConfig, String> {
    let mut normalized = HotkeysConfig::default();
    let mut used = Vec::<(String, HotkeyAction)>::new();
    for action in HotkeyAction::ALL {
        let Some(raw) = config.get(action).map(str::trim).filter(|v| !v.is_empty()) else {
            continue;
        };
        let canonical = parse_shortcut(raw)?.canonical();
        if let Some((_, other)) = used.iter().find(|(existing, _)| existing == &canonical) {
            return Err(format!("快捷键 {canonical} 与「{}」冲突", other.label()));
        }
        used.push((canonical.clone(), action));
        normalized.set(action, Some(canonical));
    }
    Ok(normalized)
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::Duration;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_APP, WM_HOTKEY, WM_QUIT,
    };

    const WM_HOTKEYS_RELOAD: u32 = WM_APP + 1;
    const ERROR_HOTKEY_ALREADY_REGISTERED: u32 = 1409;

    struct DesiredState {
        config: HotkeysConfig,
        suspended: bool,
        reply: Option<mpsc::SyncSender<HotkeysStatus>>,
    }

    pub struct HotkeyManager {
        thread_id: u32,
        desired: Arc<Mutex<DesiredState>>,
    }

    fn key_to_vk(key: ShortcutKey) -> u32 {
        match key {
            ShortcutKey::Letter(byte) => u32::from(byte),
            ShortcutKey::Digit(byte) => u32::from(byte),
            ShortcutKey::Function(number) => 0x70 + u32::from(number - 1),
            ShortcutKey::Space => 0x20,
            ShortcutKey::Tab => 0x09,
            ShortcutKey::PageUp => 0x21,
            ShortcutKey::PageDown => 0x22,
            ShortcutKey::End => 0x23,
            ShortcutKey::Home => 0x24,
            ShortcutKey::Left => 0x25,
            ShortcutKey::Up => 0x26,
            ShortcutKey::Right => 0x27,
            ShortcutKey::Down => 0x28,
            ShortcutKey::Insert => 0x2D,
            ShortcutKey::Delete => 0x2E,
            ShortcutKey::Semicolon => 0xBA,
            ShortcutKey::Equal => 0xBB,
            ShortcutKey::Comma => 0xBC,
            ShortcutKey::Minus => 0xBD,
            ShortcutKey::Period => 0xBE,
            ShortcutKey::Slash => 0xBF,
            ShortcutKey::Backquote => 0xC0,
            ShortcutKey::BracketLeft => 0xDB,
            ShortcutKey::Backslash => 0xDC,
            ShortcutKey::BracketRight => 0xDD,
            ShortcutKey::Quote => 0xDE,
        }
    }

    fn modifiers_to_win(parsed: ParsedShortcut) -> u32 {
        let mut mods = MOD_NOREPEAT;
        if parsed.ctrl {
            mods |= MOD_CONTROL;
        }
        if parsed.alt {
            mods |= MOD_ALT;
        }
        if parsed.shift {
            mods |= MOD_SHIFT;
        }
        if parsed.super_key {
            mods |= MOD_WIN;
        }
        mods
    }

    fn apply_on_thread(
        registered: &mut Vec<HotkeyAction>,
        config: &HotkeysConfig,
        suspended: bool,
    ) -> HotkeysStatus {
        for action in registered.drain(..) {
            unsafe {
                UnregisterHotKey(std::ptr::null_mut(), action.id());
            }
        }
        let mut status = HotkeysStatus::default();
        if suspended {
            return status;
        }
        for action in HotkeyAction::ALL {
            let Some(raw) = config.get(action).map(str::trim).filter(|v| !v.is_empty()) else {
                continue;
            };
            match parse_shortcut(raw) {
                Ok(parsed) => {
                    let ok = unsafe {
                        RegisterHotKey(
                            std::ptr::null_mut(),
                            action.id(),
                            modifiers_to_win(parsed),
                            key_to_vk(parsed.key),
                        ) != 0
                    };
                    if ok {
                        registered.push(action);
                        status.set(
                            action,
                            HotkeyBindingStatus {
                                registered: true,
                                error: None,
                            },
                        );
                    } else {
                        let code = unsafe { GetLastError() };
                        let message = if code == ERROR_HOTKEY_ALREADY_REGISTERED {
                            "已被其他程序占用".to_string()
                        } else {
                            format!("注册失败（错误码 {code}）")
                        };
                        status.set(
                            action,
                            HotkeyBindingStatus {
                                registered: false,
                                error: Some(message),
                            },
                        );
                    }
                }
                Err(error) => {
                    status.set(
                        action,
                        HotkeyBindingStatus {
                            registered: false,
                            error: Some(error),
                        },
                    );
                }
            }
        }
        status
    }

    impl HotkeyManager {
        pub fn new(app: AppHandle) -> Self {
            let desired = Arc::new(Mutex::new(DesiredState {
                config: HotkeysConfig::default(),
                suspended: false,
                reply: None,
            }));
            let worker_desired = Arc::clone(&desired);
            let (ready_tx, ready_rx) = mpsc::sync_channel::<u32>(1);
            let _ = std::thread::Builder::new()
                .name("aio-float-hotkeys".into())
                .spawn(move || {
                    let mut msg: MSG = unsafe { std::mem::zeroed() };
                    // Force Win32 message queue creation before publishing thread ID.
                    unsafe {
                        PeekMessageW(&mut msg, std::ptr::null_mut(), WM_APP, WM_APP, PM_NOREMOVE);
                    }
                    let thread_id = unsafe { GetCurrentThreadId() };
                    let _ = ready_tx.send(thread_id);
                    let mut registered = Vec::<HotkeyAction>::new();
                    while unsafe { GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) } > 0 {
                        match msg.message {
                            WM_HOTKEYS_RELOAD => {
                                let snapshot = worker_desired.lock().ok().map(|mut state| {
                                    (state.config.clone(), state.suspended, state.reply.take())
                                });
                                if let Some((config, suspended, reply)) = snapshot {
                                    let status =
                                        apply_on_thread(&mut registered, &config, suspended);
                                    if let Some(reply) = reply {
                                        let _ = reply.send(status);
                                    }
                                }
                            }
                            WM_HOTKEY => {
                                if let Some(action) =
                                    i32::try_from(msg.wParam).ok().and_then(HotkeyAction::from_id)
                                {
                                    let handle = app.clone();
                                    let _ = app.run_on_main_thread(move || {
                                        crate::handle_hotkey(&handle, action);
                                    });
                                }
                            }
                            _ => {}
                        }
                    }
                    for action in registered.drain(..) {
                        unsafe {
                            UnregisterHotKey(std::ptr::null_mut(), action.id());
                        }
                    }
                });
            let thread_id = ready_rx.recv_timeout(Duration::from_secs(2)).unwrap_or(0);
            Self { thread_id, desired }
        }

        fn reload(&self, update: impl FnOnce(&mut DesiredState)) -> HotkeysStatus {
            if self.thread_id == 0 {
                return HotkeysStatus::default();
            }
            let (reply_tx, reply_rx) = mpsc::sync_channel(1);
            if let Ok(mut state) = self.desired.lock() {
                update(&mut state);
                state.reply = Some(reply_tx);
            } else {
                return HotkeysStatus::default();
            }
            unsafe {
                PostThreadMessageW(self.thread_id, WM_HOTKEYS_RELOAD, 0, 0);
            }
            reply_rx
                .recv_timeout(Duration::from_secs(1))
                .unwrap_or_default()
        }

        pub fn apply(&self, config: &HotkeysConfig) -> HotkeysStatus {
            let next = config.clone();
            self.reload(|state| {
                state.config = next;
            })
        }

        pub fn set_suspended(&self, suspended: bool) -> HotkeysStatus {
            self.reload(|state| {
                state.suspended = suspended;
            })
        }

        pub fn shutdown(&self) {
            if self.thread_id != 0 {
                unsafe {
                    PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0);
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};

    type EventTargetRef = *mut c_void;
    type EventHandlerRef = *mut c_void;
    type EventHandlerCallRef = *mut c_void;
    type EventRef = *mut c_void;
    type EventHotKeyRef = *mut c_void;
    type OSStatus = i32;

    const K_EVENT_CLASS_KEYBOARD: u32 = 0x6B65_7962;
    const K_EVENT_HOT_KEY_PRESSED: u32 = 5;
    const K_EVENT_PARAM_DIRECT_OBJECT: u32 = 0x2D2D_2D2D;
    const TYPE_EVENT_HOT_KEY_ID: u32 = 0x686B_6964;
    const HOTKEY_SIGNATURE: u32 = 0x4149_4F46;
    const CMD_KEY: u32 = 1 << 8;
    const SHIFT_KEY: u32 = 1 << 9;
    const OPTION_KEY: u32 = 1 << 11;
    const CONTROL_KEY: u32 = 1 << 12;

    #[repr(C)]
    struct EventTypeSpec {
        event_class: u32,
        event_kind: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct EventHotKeyID {
        signature: u32,
        id: u32,
    }

    type EventHandlerUPP =
        extern "C" fn(EventHandlerCallRef, EventRef, *mut c_void) -> OSStatus;

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn GetApplicationEventTarget() -> EventTargetRef;
        fn InstallEventHandler(
            in_target: EventTargetRef,
            in_handler: EventHandlerUPP,
            in_num_types: u32,
            in_list: *const EventTypeSpec,
            in_user_data: *mut c_void,
            out_ref: *mut EventHandlerRef,
        ) -> OSStatus;
        fn RegisterEventHotKey(
            in_hot_key_code: u32,
            in_hot_key_modifiers: u32,
            in_hot_key_id: EventHotKeyID,
            in_target: EventTargetRef,
            in_options: u32,
            out_ref: *mut EventHotKeyRef,
        ) -> OSStatus;
        fn UnregisterEventHotKey(in_hot_key: EventHotKeyRef) -> OSStatus;
        fn GetEventParameter(
            in_event: EventRef,
            in_name: u32,
            in_desired_type: u32,
            out_actual_type: *mut u32,
            in_buffer_size: usize,
            out_actual_size: *mut usize,
            out_data: *mut c_void,
        ) -> OSStatus;
    }

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

    extern "C" fn hotkey_callback(
        _next_handler: EventHandlerCallRef,
        event: EventRef,
        _user_data: *mut c_void,
    ) -> OSStatus {
        let mut hotkey_id = EventHotKeyID {
            signature: 0,
            id: 0,
        };
        let status = unsafe {
            GetEventParameter(
                event,
                K_EVENT_PARAM_DIRECT_OBJECT,
                TYPE_EVENT_HOT_KEY_ID,
                std::ptr::null_mut(),
                std::mem::size_of::<EventHotKeyID>(),
                std::ptr::null_mut(),
                (&mut hotkey_id as *mut EventHotKeyID).cast::<c_void>(),
            )
        };
        if status == 0 && hotkey_id.signature == HOTKEY_SIGNATURE {
            if let (Some(action), Some(app)) = (
                i32::try_from(hotkey_id.id)
                    .ok()
                    .and_then(HotkeyAction::from_id),
                APP_HANDLE.get(),
            ) {
                crate::handle_hotkey(app, action);
            }
        }
        0
    }

    fn key_to_mac_vk(key: ShortcutKey) -> Option<u32> {
        let code = match key {
            ShortcutKey::Letter(b'A') => 0x00,
            ShortcutKey::Letter(b'S') => 0x01,
            ShortcutKey::Letter(b'D') => 0x02,
            ShortcutKey::Letter(b'F') => 0x03,
            ShortcutKey::Letter(b'H') => 0x04,
            ShortcutKey::Letter(b'G') => 0x05,
            ShortcutKey::Letter(b'Z') => 0x06,
            ShortcutKey::Letter(b'X') => 0x07,
            ShortcutKey::Letter(b'C') => 0x08,
            ShortcutKey::Letter(b'V') => 0x09,
            ShortcutKey::Letter(b'B') => 0x0B,
            ShortcutKey::Letter(b'Q') => 0x0C,
            ShortcutKey::Letter(b'W') => 0x0D,
            ShortcutKey::Letter(b'E') => 0x0E,
            ShortcutKey::Letter(b'R') => 0x0F,
            ShortcutKey::Letter(b'Y') => 0x10,
            ShortcutKey::Letter(b'T') => 0x11,
            ShortcutKey::Digit(b'1') => 0x12,
            ShortcutKey::Digit(b'2') => 0x13,
            ShortcutKey::Digit(b'3') => 0x14,
            ShortcutKey::Digit(b'4') => 0x15,
            ShortcutKey::Digit(b'6') => 0x16,
            ShortcutKey::Digit(b'5') => 0x17,
            ShortcutKey::Equal => 0x18,
            ShortcutKey::Digit(b'9') => 0x19,
            ShortcutKey::Digit(b'7') => 0x1A,
            ShortcutKey::Minus => 0x1B,
            ShortcutKey::Digit(b'8') => 0x1C,
            ShortcutKey::Digit(b'0') => 0x1D,
            ShortcutKey::BracketRight => 0x1E,
            ShortcutKey::Letter(b'O') => 0x1F,
            ShortcutKey::Letter(b'U') => 0x20,
            ShortcutKey::BracketLeft => 0x21,
            ShortcutKey::Letter(b'I') => 0x22,
            ShortcutKey::Letter(b'P') => 0x23,
            ShortcutKey::Letter(b'L') => 0x25,
            ShortcutKey::Letter(b'J') => 0x26,
            ShortcutKey::Quote => 0x27,
            ShortcutKey::Letter(b'K') => 0x28,
            ShortcutKey::Semicolon => 0x29,
            ShortcutKey::Backslash => 0x2A,
            ShortcutKey::Comma => 0x2B,
            ShortcutKey::Slash => 0x2C,
            ShortcutKey::Letter(b'N') => 0x2D,
            ShortcutKey::Letter(b'M') => 0x2E,
            ShortcutKey::Period => 0x2F,
            ShortcutKey::Tab => 0x30,
            ShortcutKey::Space => 0x31,
            ShortcutKey::Backquote => 0x32,
            ShortcutKey::Delete => 0x75,
            ShortcutKey::Home => 0x73,
            ShortcutKey::End => 0x77,
            ShortcutKey::PageUp => 0x74,
            ShortcutKey::PageDown => 0x79,
            ShortcutKey::Left => 0x7B,
            ShortcutKey::Right => 0x7C,
            ShortcutKey::Down => 0x7D,
            ShortcutKey::Up => 0x7E,
            ShortcutKey::Function(1) => 0x7A,
            ShortcutKey::Function(2) => 0x78,
            ShortcutKey::Function(3) => 0x63,
            ShortcutKey::Function(4) => 0x76,
            ShortcutKey::Function(5) => 0x60,
            ShortcutKey::Function(6) => 0x61,
            ShortcutKey::Function(7) => 0x62,
            ShortcutKey::Function(8) => 0x64,
            ShortcutKey::Function(9) => 0x65,
            ShortcutKey::Function(10) => 0x6D,
            ShortcutKey::Function(11) => 0x67,
            ShortcutKey::Function(12) => 0x6F,
            _ => return None,
        };
        Some(code)
    }

    fn modifiers_to_mac(parsed: ParsedShortcut) -> u32 {
        let mut mods = 0;
        if parsed.ctrl {
            mods |= CONTROL_KEY;
        }
        if parsed.alt {
            mods |= OPTION_KEY;
        }
        if parsed.shift {
            mods |= SHIFT_KEY;
        }
        if parsed.super_key {
            mods |= CMD_KEY;
        }
        mods
    }

    struct RawHotKey(EventHotKeyRef);
    unsafe impl Send for RawHotKey {}

    struct Inner {
        config: HotkeysConfig,
        suspended: bool,
        handles: Vec<RawHotKey>,
    }

    pub struct HotkeyManager {
        inner: Mutex<Inner>,
    }

    impl HotkeyManager {
        pub fn new(app: AppHandle) -> Self {
            let _ = APP_HANDLE.set(app);
            let spec = EventTypeSpec {
                event_class: K_EVENT_CLASS_KEYBOARD,
                event_kind: K_EVENT_HOT_KEY_PRESSED,
            };
            let mut handler_ref: EventHandlerRef = std::ptr::null_mut();
            unsafe {
                let target = GetApplicationEventTarget();
                let _ = InstallEventHandler(
                    target,
                    hotkey_callback,
                    1,
                    &spec,
                    std::ptr::null_mut(),
                    &mut handler_ref,
                );
            }
            Self {
                inner: Mutex::new(Inner {
                    config: HotkeysConfig::default(),
                    suspended: false,
                    handles: Vec::new(),
                }),
            }
        }

        fn sync(&self) -> HotkeysStatus {
            let Ok(mut inner) = self.inner.lock() else {
                return HotkeysStatus::default();
            };
            unsafe {
                for raw in inner.handles.drain(..) {
                    let _ = UnregisterEventHotKey(raw.0);
                }
            }
            let mut status = HotkeysStatus::default();
            if inner.suspended {
                return status;
            }
            let config = inner.config.clone();
            let target = unsafe { GetApplicationEventTarget() };
            for action in HotkeyAction::ALL {
                let Some(raw) = config.get(action).map(str::trim).filter(|v| !v.is_empty()) else {
                    continue;
                };
                match parse_shortcut(raw) {
                    Ok(parsed) => {
                        let Some(vk) = key_to_mac_vk(parsed.key) else {
                            status.set(
                                action,
                                HotkeyBindingStatus {
                                    registered: false,
                                    error: Some("macOS 暂不支持该按键".into()),
                                },
                            );
                            continue;
                        };
                        let mut handle: EventHotKeyRef = std::ptr::null_mut();
                        let res = unsafe {
                            RegisterEventHotKey(
                                vk,
                                modifiers_to_mac(parsed),
                                EventHotKeyID {
                                    signature: HOTKEY_SIGNATURE,
                                    id: action.id() as u32,
                                },
                                target,
                                0,
                                &mut handle,
                            )
                        };
                        if res == 0 && !handle.is_null() {
                            inner.handles.push(RawHotKey(handle));
                            status.set(
                                action,
                                HotkeyBindingStatus {
                                    registered: true,
                                    error: None,
                                },
                            );
                        } else {
                            status.set(
                                action,
                                HotkeyBindingStatus {
                                    registered: false,
                                    error: Some("已被其他程序占用".into()),
                                },
                            );
                        }
                    }
                    Err(error) => {
                        status.set(
                            action,
                            HotkeyBindingStatus {
                                registered: false,
                                error: Some(error),
                            },
                        );
                    }
                }
            }
            status
        }

        pub fn apply(&self, config: &HotkeysConfig) -> HotkeysStatus {
            if let Ok(mut inner) = self.inner.lock() {
                inner.config = config.clone();
            }
            self.sync()
        }

        pub fn set_suspended(&self, suspended: bool) -> HotkeysStatus {
            if let Ok(mut inner) = self.inner.lock() {
                inner.suspended = suspended;
            }
            self.sync()
        }

        pub fn shutdown(&self) {
            if let Ok(mut inner) = self.inner.lock() {
                unsafe {
                    for raw in inner.handles.drain(..) {
                        let _ = UnregisterEventHotKey(raw.0);
                    }
                }
            }
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::*;
    use std::sync::Mutex;

    pub struct HotkeyManager {
        state: Mutex<(HotkeysConfig, bool)>,
    }

    impl HotkeyManager {
        pub fn new(_app: AppHandle) -> Self {
            Self {
                state: Mutex::new((HotkeysConfig::default(), false)),
            }
        }

        fn status(&self) -> HotkeysStatus {
            let Ok(guard) = self.state.lock() else {
                return HotkeysStatus::default();
            };
            let mut status = HotkeysStatus::default();
            if guard.1 {
                return status;
            }
            for action in HotkeyAction::ALL {
                if guard
                    .0
                    .get(action)
                    .map(str::trim)
                    .is_some_and(|v| !v.is_empty())
                {
                    status.set(
                        action,
                        HotkeyBindingStatus {
                            registered: false,
                            error: Some("当前系统暂不支持全局快捷键".into()),
                        },
                    );
                }
            }
            status
        }

        pub fn apply(&self, config: &HotkeysConfig) -> HotkeysStatus {
            if let Ok(mut guard) = self.state.lock() {
                guard.0 = config.clone();
            }
            self.status()
        }

        pub fn set_suspended(&self, suspended: bool) -> HotkeysStatus {
            if let Ok(mut guard) = self.state.lock() {
                guard.1 = suspended;
            }
            self.status()
        }

        pub fn shutdown(&self) {}
    }
}

pub use platform::HotkeyManager;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_canonicalizes_modifier_aliases_and_keys() {
        assert_eq!(
            parse_shortcut("shift + control + f").unwrap().canonical(),
            "Ctrl+Shift+F"
        );
        assert_eq!(
            parse_shortcut("Option+Cmd+Space").unwrap().canonical(),
            "Alt+Super+Space"
        );
        assert_eq!(parse_shortcut("f9").unwrap().canonical(), "F9");
        assert_eq!(
            parse_shortcut("Ctrl+Alt+`").unwrap().canonical(),
            "Ctrl+Alt+Backquote"
        );
        assert!(parse_shortcut("A").is_err());
        assert!(parse_shortcut("Ctrl+Ctrl+A").is_err());
        assert!(parse_shortcut("Alt+F4").is_err());
        assert!(parse_shortcut("Ctrl+Alt+Delete").is_err());
        assert!(parse_shortcut("Ctrl+").is_err());
    }

    #[test]
    fn rejects_duplicate_hotkeys_across_actions_and_clears_blanks() {
        let ok = canonicalize_hotkeys(&HotkeysConfig {
            toggle_visible: Some("alt+shift+h".into()),
            toggle_click_through: Some("   ".into()),
            toggle_capsule: Some("Ctrl+Alt+C".into()),
            toggle_lock: None,
        })
        .unwrap();
        assert_eq!(ok.toggle_visible.as_deref(), Some("Alt+Shift+H"));
        assert_eq!(ok.toggle_click_through, None);
        assert_eq!(ok.toggle_capsule.as_deref(), Some("Ctrl+Alt+C"));

        let dup = canonicalize_hotkeys(&HotkeysConfig {
            toggle_visible: Some("Alt+Shift+H".into()),
            toggle_click_through: Some("shift+option+h".into()),
            toggle_capsule: None,
            toggle_lock: None,
        });
        assert!(dup.is_err());
    }
}
