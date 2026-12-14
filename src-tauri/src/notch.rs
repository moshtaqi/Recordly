//! The notch window: where it sits, which part of it takes the mouse, and when it counts as hovered.
//!
//! The window is larger than the notch so the shape can grow without resizing the window, which
//! would flicker. Everything outside the shape the front end reports lets clicks through to the
//! desktop. Hover is decided here, from the real cursor position, because a click-through window
//! never receives mouse events of its own.

use std::{sync::Arc, thread, time::Duration};

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};
use windows::Win32::{
    Foundation::{HWND, POINT},
    UI::WindowsAndMessaging::{GetCursorPos, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE},
};

/// A rectangle in the window's own CSS pixels, as the front end measures it.
#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    fn contains(&self, x: f64, y: f64, pad: f64) -> bool {
        x >= self.x - pad && x <= self.x + self.width + pad && y >= self.y - pad && y <= self.y + self.height + pad
    }
}

#[derive(Default)]
pub struct NotchState {
    /// The area that currently takes clicks: the visible shape.
    pub hit: Mutex<Rect>,
    /// While true the notch keeps its hover state regardless of the cursor (a menu is open, etc).
    pub pinned: Mutex<bool>,
}

/// Puts the notch at the top centre of the primary screen and keeps it out of recordings.
pub fn place(window: &WebviewWindow) -> tauri::Result<()> {
    if let Some(monitor) = window.primary_monitor()? {
        let size = window.outer_size()?;
        let x = monitor.position().x + (monitor.size().width as i32 - size.width as i32) / 2;
        window.set_position(PhysicalPosition::new(x, monitor.position().y))?;
    }

    // Recordings and screenshots must never contain the notch itself. NOTCH_DEV_VISIBLE=1 lets
    // development screenshots see it.
    let visible_to_capture = std::env::var_os("NOTCH_DEV_VISIBLE").is_some();
    if let (false, Ok(hwnd)) = (visible_to_capture, window.hwnd()) {
        unsafe {
            let _ = SetWindowDisplayAffinity(HWND(hwnd.0), WDA_EXCLUDEFROMCAPTURE);
        }
    }

    window.set_ignore_cursor_events(true)?;
    window.show()?;
    Ok(())
}

/// Keeps a window out of every recording and screenshot.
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

/// Watches the cursor and switches click-through and hover as it crosses the notch.
pub fn watch(app: AppHandle, state: Arc<NotchState>) {
    thread::spawn(move || {
        let mut takes_clicks = false;
        let mut hovered = false;

        loop {
            thread::sleep(Duration::from_millis(16));
            let Some(window) = app.get_webview_window("notch") else { continue };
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

            // A little slack around the shape, and the very top edge of the screen above it, so a
            // flick of the mouse to the top of the screen opens it the way a menu bar would.
            let near = hit.contains(x, y, 6.0) || (y <= 2.0 && hit.contains(x, 0.0, 24.0));
            let now = near || *state.pinned.lock();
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
