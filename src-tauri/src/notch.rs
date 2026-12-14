//! The bar's window: a transparent layer over the whole primary display, so the pill can sit on any
//! edge and travel between edges without the window ever moving or resizing (which would flicker).
//!
//! Everything outside the shape the front end reports lets clicks through to the desktop. Hover is
//! decided here, from the real cursor position, because a click-through window never receives
//! mouse events of its own. The same thread notices full-screen apps so the bar can step aside.

use std::{sync::Arc, thread, time::Duration};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    UI::{
        Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN},
        WindowsAndMessaging::{
            GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowRect, GetWindowLongPtrW, GetWindowThreadProcessId, IsZoomed, SetWindowDisplayAffinity, SetWindowLongPtrW,
            GWL_EXSTYLE, WS_EX_NOACTIVATE,
            WDA_EXCLUDEFROMCAPTURE,
        },
    },
};

/// A rectangle in the window's own CSS pixels, as the front end measures it.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    fn contains(&self, x: f64, y: f64, pad: f64) -> bool {
        self.width > 0.0 && x >= self.x - pad && x <= self.x + self.width + pad && y >= self.y - pad && y <= self.y + self.height + pad
    }
}

#[derive(Default)]
pub struct NotchState {
    /// The area that currently takes clicks: the visible shape.
    pub hit: Mutex<Rect>,
    /// While true the bar keeps its hover state regardless of the cursor (a menu is open, etc).
    pub pinned: Mutex<bool>,
    /// The display's work area (without the taskbar) in the window's CSS pixels.
    pub work: Mutex<Rect>,
}

/// Covers the primary display, keeps the layer out of recordings and lets clicks through.
pub fn place(window: &WebviewWindow, state: &NotchState) -> tauri::Result<()> {
    if let Some(monitor) = window.primary_monitor()? {
        let (pos, size, scale) = (*monitor.position(), *monitor.size(), monitor.scale_factor());
        window.set_position(PhysicalPosition::new(pos.x, pos.y))?;
        window.set_size(PhysicalSize::new(size.width, size.height))?;
        let work = monitor.work_area();
        *state.work.lock() = Rect {
            x: (work.position.x - pos.x) as f64 / scale,
            y: (work.position.y - pos.y) as f64 / scale,
            width: work.size.width as f64 / scale,
            height: work.size.height as f64 / scale,
        };
    }

    exclude_from_capture(window);
    // Clicking the bar must not take focus from the app being recorded.
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let hwnd = HWND(hwnd.0);
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_NOACTIVATE.0 as isize);
        }
    }
    window.set_ignore_cursor_events(true)?;
    window.show()?;
    Ok(())
}

/// Keeps a window out of every recording and screenshot. NOTCH_DEV_VISIBLE=1 lets development
/// screenshots see it.
pub fn exclude_from_capture(window: &WebviewWindow) {
    if std::env::var_os("NOTCH_DEV_VISIBLE").is_some() {
        return;
    }
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = SetWindowDisplayAffinity(HWND(hwnd.0), WDA_EXCLUDEFROMCAPTURE);
        }
    }
}

/// True when a video, game or slideshow fills the screen in front. Our own windows never count.
fn fullscreen_in_front() -> Option<bool> {
    // Option kept so a check that cannot decide can leave the last answer standing.
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return Some(false);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        // Our own layer only comes to the front when nothing full screen is there.
        if pid == std::process::id() {
            return Some(false);
        }
        let mut class = [0u16; 64];
        let n = GetClassNameW(fg, &mut class) as usize;
        let class = String::from_utf16_lossy(&class[..n]);
        if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
            return Some(false);
        }
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE || state == QUNS_BUSY {
                return Some(true);
            }
        }
        // A browser video in full screen does not always set the state above; compare its frame
        // with the whole monitor instead. A maximised window is not full screen: it keeps the
        // taskbar, and its frame hangs a few pixels past every edge.
        if IsZoomed(fg).as_bool() {
            return Some(false);
        }
        let mut rect = RECT::default();
        if GetWindowRect(fg, &mut rect).is_err() {
            return Some(false);
        }
        let monitor = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Some(false);
        }
        let m = info.rcMonitor;
        let near = |a: i32, b: i32| (a - b).abs() <= 2;
        Some(near(rect.left, m.left) && near(rect.top, m.top) && near(rect.right, m.right) && near(rect.bottom, m.bottom))
    }
}

/// Watches the cursor and switches click-through and hover as it crosses the bar, and tells the
/// page when a full-screen app comes and goes.
pub fn watch(app: AppHandle, state: Arc<NotchState>) {
    thread::spawn(move || {
        let mut takes_clicks = false;
        let mut hovered = false;
        let mut fullscreen = false;
        let mut tick = 0u32;

        loop {
            thread::sleep(Duration::from_millis(16));
            tick = tick.wrapping_add(1);
            let Some(window) = app.get_webview_window("notch") else { continue };

            if tick % 30 == 0 {
                if let Some(now) = fullscreen_in_front() {
                    if now != fullscreen {
                        fullscreen = now;
                        let _ = app.emit_to("notch", "notch://fullscreen", fullscreen);
                    }
                }
            }

            let (Ok(origin), Ok(scale)) = (window.outer_position(), window.scale_factor()) else { continue };
            let mut cursor = POINT::default();
            if unsafe { GetCursorPos(&mut cursor) }.is_err() {
                continue;
            }

            let x = (cursor.x - origin.x) as f64 / scale;
            let y = (cursor.y - origin.y) as f64 / scale;
            let hit = *state.hit.lock();

            let inside = hit.contains(x, y, 0.0);
            if inside != takes_clicks {
                takes_clicks = inside;
                let _ = window.set_ignore_cursor_events(!inside);
            }

            let now = hit.contains(x, y, 6.0) || *state.pinned.lock();
            if now != hovered {
                hovered = now;
                let _ = app.emit_to("notch", "notch://hover", hovered);
            }
        }
    });
}

#[tauri::command]
pub fn notch_set_hit(state: tauri::State<'_, Arc<NotchState>>, rect: Rect) {
    *state.hit.lock() = rect;
}

#[tauri::command]
pub fn notch_pin(state: tauri::State<'_, Arc<NotchState>>, pinned: bool) {
    *state.pinned.lock() = pinned;
}

/// The work area the bar docks inside, in the window's CSS pixels.
#[tauri::command]
pub fn notch_work_area(state: tauri::State<'_, Arc<NotchState>>) -> Rect {
    *state.work.lock()
}
