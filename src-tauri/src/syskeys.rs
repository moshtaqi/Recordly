//! Takes over Windows' own capture keys while the app runs: Print Screen and Win+Shift+S open
//! Notch Recorder's screenshot, Win+Shift+R its recording. Nothing in Windows is changed, so the
//! keys go back to Windows the moment the app quits or the setting is turned off.
//!
//! A low-level keyboard hook sees these keys before Windows does and swallows them. A Win chord
//! also has its Win key masked, or releasing it would open Start.

use std::sync::{
    atomic::{AtomicBool, AtomicU32, Ordering},
    OnceLock,
};

use tauri::{AppHandle, Manager};
use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL,
            VK_LWIN, VK_MENU, VK_R, VK_RWIN, VK_S, VK_SHIFT, VK_SNAPSHOT,
        },
        WindowsAndMessaging::{
            CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetMessageW, SetTimer, SetWindowsHookExW, TranslateMessage,
            UnhookWindowsHookEx, WM_TIMER,
            KBDLLHOOKSTRUCT, LLKHF_INJECTED, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
        },
    },
};

use crate::app::{AppState, Choice, PickKind};

static APP: OnceLock<AppHandle> = OnceLock::new();
static ENABLED: AtomicBool = AtomicBool::new(true);
/// The key whose press was taken, so its release is taken too and no app sees half a keystroke.
static HELD: AtomicU32 = AtomicU32::new(0);
static TEST_INPUT: OnceLock<bool> = OnceLock::new();
/// An unassigned key code, sent between a Win press and release so Start does not open.
const MASK: u16 = 0xE8;

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::SeqCst);
}

fn down(vk: VIRTUAL_KEY) -> bool {
    unsafe { GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000 != 0 }
}

fn mask_win_key() {
    let key = |flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(MASK), dwFlags: flags, ..Default::default() } },
    };
    unsafe {
        SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], std::mem::size_of::<INPUT>() as i32);
    }
}

enum Action {
    PickShot,
    ScreenNow,
    WindowNow,
    Record,
}

/// What a key press means, or None to leave it to Windows.
fn action_for(vk: u32) -> Option<Action> {
    let win = down(VK_LWIN) || down(VK_RWIN);
    let shift = down(VK_SHIFT);
    let ctrl = down(VK_CONTROL);
    let alt = down(VK_MENU);
    if ctrl {
        return None;
    }
    if vk == VK_SNAPSHOT.0 as u32 {
        return Some(match (win, alt) {
            (true, _) => Action::ScreenNow,
            (false, true) => Action::WindowNow,
            _ => Action::PickShot,
        });
    }
    if win && shift && !alt {
        if vk == VK_S.0 as u32 {
            return Some(Action::PickShot);
        }
        if vk == VK_R.0 as u32 {
            return Some(Action::Record);
        }
    }
    None
}

fn run(action: Action) {
    let Some(app) = APP.get().cloned() else { return };
    // Off the hook's thread: Windows drops a hook that takes too long to answer.
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        match action {
            Action::PickShot => {
                let _ = crate::app::pick(&app, PickKind::Shot);
            }
            Action::Record => {
                if state.is_recording() {
                    crate::app::finish(app.clone(), false);
                } else {
                    let _ = crate::app::pick(&app, PickKind::Region);
                }
            }
            Action::ScreenNow | Action::WindowNow => {
                if state.is_busy() {
                    return;
                }
                let monitors = crate::displays::monitors();
                let choice = if matches!(action, Action::WindowNow) {
                    let hwnd = unsafe { GetForegroundWindow() }.0 as isize;
                    match crate::displays::windows().into_iter().find(|w| w.hwnd == hwnd) {
                        Some(w) => Choice::Window { hwnd, title: w.title },
                        None => return,
                    }
                } else {
                    let (cx, cy) = crate::displays::cursor();
                    let m = monitors.iter().find(|m| m.contains(cx, cy)).or(monitors.first());
                    match m {
                        Some(m) => Choice::Monitor { index: m.index },
                        None => return,
                    }
                };
                crate::shots::freeze(&monitors);
                if let Err(e) = crate::shots::take(&app, choice) {
                    eprintln!("screenshot: {e}");
                }
            }
        }
    });
}

unsafe extern "system" fn hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && ENABLED.load(Ordering::Relaxed) {
        let k = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        // Simulated keys are left alone (the mask key among them), except in tests.
        let injected = k.flags.0 & LLKHF_INJECTED.0 != 0;
        if k.vkCode != MASK as u32 && (!injected || *TEST_INPUT.get_or_init(|| std::env::var_os("NOTCH_TEST_INPUT").is_some())) {
            let msg = wparam.0 as u32;
            let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
            let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
            if is_down {
                if HELD.load(Ordering::Relaxed) == k.vkCode {
                    return LRESULT(1); // key repeat of a key already taken
                }
                if let Some(action) = action_for(k.vkCode) {
                    HELD.store(k.vkCode, Ordering::Relaxed);
                    if down(VK_LWIN) || down(VK_RWIN) {
                        mask_win_key();
                    }
                    run(action);
                    return LRESULT(1);
                }
            } else if is_up {
                if HELD.load(Ordering::Relaxed) == k.vkCode {
                    HELD.store(0, Ordering::Relaxed);
                    return LRESULT(1);
                }
                // Some keyboards send Print Screen as a release only.
                if k.vkCode == VK_SNAPSHOT.0 as u32 {
                    if let Some(action) = action_for(k.vkCode) {
                        run(action);
                        return LRESULT(1);
                    }
                }
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

/// Installs the hook on its own thread, which waits for messages for as long as the app runs.
/// Windows removes a low-level hook without telling anyone if it once answers too slowly, so the
/// hook is put back every 20 seconds.
pub fn start(app: AppHandle, enabled: bool) {
    set_enabled(enabled);
    let _ = APP.set(app);
    std::thread::spawn(|| unsafe {
        let install = || SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook), None, 0).ok();
        let mut current = install();
        if current.is_none() {
            eprintln!("could not watch the capture keys");
        }
        let _ = SetTimer(None, 0, 20_000, None);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.message == WM_TIMER {
                if let Some(fresh) = install() {
                    if let Some(old) = current.replace(fresh) {
                        let _ = UnhookWindowsHookEx(old);
                    }
                }
                continue;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}
