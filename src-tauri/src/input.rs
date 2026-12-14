//! Clicks, key presses and the pointer path during a recording, saved next to the video so the
//! editor can show them (and the export can burn them in) without touching the original frames.
//!
//! Typed text is never stored. Letters, digits and punctuation pressed without Ctrl, Alt or the
//! Windows key become a plain "typing" mark; only shortcuts and named keys (Enter, Esc, arrows…)
//! keep their names. A recording of someone logging in must not contain their password.

use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
    time::Instant,
};

use parking_lot::Mutex;
use serde::Serialize;
use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::Threading::GetCurrentThreadId,
    UI::{
        Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT},
        WindowsAndMessaging::{
            CallNextHookEx, DispatchMessageW, GetMessageW, PostThreadMessageW, SetWindowsHookExW, TranslateMessage,
            UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN,
            WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_QUIT, WM_RBUTTONDOWN,
            WM_RBUTTONUP, WM_SYSKEYDOWN,
        },
    },
};

use crate::recorder::Control;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum InputEvent {
    /// A button went down at a point, in physical screen pixels.
    Down { t: f64, x: i32, y: i32, button: &'static str },
    Up { t: f64, x: i32, y: i32, button: &'static str },
    Move { t: f64, x: i32, y: i32 },
    Scroll { t: f64, x: i32, y: i32 },
    /// A shortcut or named key, e.g. "Ctrl + S" or "Enter".
    Key { t: f64, label: String },
    /// Ordinary typing, contents not kept.
    Typing { t: f64 },
}

struct Sink {
    control: Arc<Control>,
    events: Arc<Mutex<Vec<InputEvent>>>,
    last_move: f64,
}

thread_local! {
    static SINK: RefCell<Option<Sink>> = const { RefCell::new(None) };
}

pub struct InputLog {
    events: Arc<Mutex<Vec<InputEvent>>>,
    thread_id: Arc<AtomicU32>,
    thread: Option<JoinHandle<()>>,
}

impl InputLog {
    pub fn start(control: Arc<Control>) -> Self {
        let events = Arc::new(Mutex::new(Vec::with_capacity(4096)));
        let thread_id = Arc::new(AtomicU32::new(0));
        let (ready_tx, ready_rx) = mpsc::channel();

        let (ev, tid) = (events.clone(), thread_id.clone());
        let thread = thread::Builder::new()
            .name("input-log".into())
            .spawn(move || {
                tid.store(unsafe { GetCurrentThreadId() }, Ordering::SeqCst);
                SINK.with(|s| *s.borrow_mut() = Some(Sink { control, events: ev, last_move: -1e9 }));
                let hooks = unsafe {
                    (
                        SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), None, 0).ok(),
                        SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_hook), None, 0).ok(),
                    )
                };
                let _ = ready_tx.send(());
                let mut msg = MSG::default();
                unsafe {
                    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    if let Some(h) = hooks.0 {
                        let _ = UnhookWindowsHookEx(h);
                    }
                    if let Some(h) = hooks.1 {
                        let _ = UnhookWindowsHookEx(h);
                    }
                }
                SINK.with(|s| *s.borrow_mut() = None);
            })
            .expect("could not start the input log thread");
        let _ = ready_rx.recv();
        Self { events, thread_id, thread: Some(thread) }
    }

    /// Stops listening and returns everything recorded.
    pub fn finish(mut self) -> Vec<InputEvent> {
        self.stop();
        std::mem::take(&mut *self.events.lock())
    }

    fn stop(&mut self) {
        let id = self.thread_id.load(Ordering::SeqCst);
        if id != 0 {
            unsafe {
                let _ = PostThreadMessageW(id, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for InputLog {
    fn drop(&mut self) {
        self.stop();
    }
}

fn record(make: impl FnOnce(f64, &mut f64) -> Option<InputEvent>) {
    SINK.with(|s| {
        if let Some(sink) = s.borrow_mut().as_mut() {
            let Some(t) = sink.control.timeline.now_ms() else { return };
            if let Some(event) = make(t, &mut sink.last_move) {
                sink.events.lock().push(event);
            }
        }
    });
}

unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let info = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        let (x, y) = (info.pt.x, info.pt.y);
        let msg = wparam.0 as u32;
        record(|t, last_move| match msg {
            WM_LBUTTONDOWN => Some(InputEvent::Down { t, x, y, button: "left" }),
            WM_RBUTTONDOWN => Some(InputEvent::Down { t, x, y, button: "right" }),
            WM_MBUTTONDOWN => Some(InputEvent::Down { t, x, y, button: "middle" }),
            WM_LBUTTONUP => Some(InputEvent::Up { t, x, y, button: "left" }),
            WM_RBUTTONUP => Some(InputEvent::Up { t, x, y, button: "right" }),
            WM_MOUSEWHEEL => Some(InputEvent::Scroll { t, x, y }),
            // About 30 points a second is plenty for a smooth path.
            WM_MOUSEMOVE if t - *last_move >= 33.0 => {
                *last_move = t;
                Some(InputEvent::Move { t, x, y })
            }
            _ => None,
        });
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

unsafe extern "system" fn key_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let msg = wparam.0 as u32;
    if code >= 0 && (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
        let info = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let vk = info.vkCode;
        record(|t, _| describe(vk).map(|label| if label.is_empty() { InputEvent::Typing { t } } else { InputEvent::Key { t, label } }));
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

fn held(vk: u16) -> bool {
    unsafe { GetKeyState(vk as i32) < 0 }
}

/// Some(label) for a shortcut or named key, Some("") for plain typing, None for a lone modifier.
fn describe(vk: u32) -> Option<String> {
    // Modifiers on their own say nothing yet.
    if matches!(vk, 0x10..=0x12 | 0xA0..=0xA5 | 0x5B | 0x5C) {
        return None;
    }
    let ctrl = held(VK_CONTROL.0);
    let alt = held(VK_MENU.0);
    let win = held(VK_LWIN.0) || held(VK_RWIN.0);
    let shift = held(VK_SHIFT.0);

    let named = match vk {
        0x0D => Some("Enter"),
        0x1B => Some("Esc"),
        0x09 => Some("Tab"),
        0x08 => Some("Backspace"),
        0x2E => Some("Delete"),
        0x20 => Some("Space"),
        0x25 => Some("←"),
        0x26 => Some("↑"),
        0x27 => Some("→"),
        0x28 => Some("↓"),
        0x21 => Some("Page Up"),
        0x22 => Some("Page Down"),
        0x24 => Some("Home"),
        0x23 => Some("End"),
        0x2C => Some("Print Screen"),
        _ => None,
    };
    let function = (0x70..=0x87).contains(&vk).then(|| format!("F{}", vk - 0x6F));

    let combo = ctrl || alt || win;
    if !combo && function.is_none() {
        // Space and Backspace while typing are part of the typing.
        return match named {
            Some("Space") | Some("Backspace") => Some(String::new()),
            Some(name) => Some(name.to_string()),
            None => Some(String::new()),
        };
    }

    let key = function.or(named.map(str::to_string)).unwrap_or_else(|| match vk {
        0x30..=0x39 | 0x41..=0x5A => char::from_u32(vk).map(|c| c.to_string()).unwrap_or_default(),
        0xBA => ";".into(),
        0xBB => "=".into(),
        0xBC => ",".into(),
        0xBD => "-".into(),
        0xBE => ".".into(),
        0xBF => "/".into(),
        0xC0 => "`".into(),
        0xDB => "[".into(),
        0xDC => "\\".into(),
        0xDD => "]".into(),
        0xDE => "'".into(),
        _ => format!("Key {vk}"),
    });

    let mut parts = vec![];
    if ctrl {
        parts.push("Ctrl");
    }
    if alt {
        parts.push("Alt");
    }
    if shift {
        parts.push("Shift");
    }
    if win {
        parts.push("Win");
    }
    parts.push(&key);
    Some(parts.join(" + "))
}
