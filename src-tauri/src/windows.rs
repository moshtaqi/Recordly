//! The app's ordinary windows: editor, markup, settings, library and pinned screenshots. They
//! draw their own black title bar, so they carry no Windows frame.

use tauri::{AppHandle, Emitter, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder};

fn query(path: Option<&str>) -> String {
    match path {
        Some(p) => {
            let encoded: String = p
                .bytes()
                .map(|b| match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                    _ => format!("%{b:02X}"),
                })
                .collect();
            format!("index.html?path={encoded}")
        }
        None => "index.html".into(),
    }
}

pub fn open(app: &AppHandle, name: &str, path: Option<&str>) -> tauri::Result<()> {
    let (title, size, min, unique) = match name {
        "editor" => ("Editor", (1280.0, 820.0), (900.0, 600.0), true),
        "markup" => ("Mark up", (1180.0, 800.0), (720.0, 520.0), true),
        "settings" => ("Settings", (560.0, 640.0), (520.0, 520.0), false),
        "library" => ("Recordings", (980.0, 680.0), (640.0, 440.0), false),
        "pin" => ("Pinned", (480.0, 320.0), (80.0, 60.0), true),
        _ => return Ok(()),
    };

    // Settings and library are single windows; bring an open one forward.
    if !unique {
        if let Some(w) = app.get_webview_window(name) {
            w.show()?;
            w.unminimize()?;
            w.set_focus()?;
            return Ok(());
        }
    }
    // The editor reuses its window for a new file.
    if name == "editor" || name == "markup" {
        if let Some(w) = app.get_webview_window(name) {
            if let Some(p) = path {
                let _ = w.emit("file://open", p);
            }
            w.show()?;
            w.unminimize()?;
            w.set_focus()?;
            return Ok(());
        }
    }

    let label = if name == "pin" { format!("pin-{}", chrono::Local::now().format("%H%M%S%3f")) } else { name.to_string() };
    let mut b = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(query(path).into()))
        .title(title)
        .decorations(false)
        .shadow(true)
        .transparent(false)
        .inner_size(size.0, size.1)
        .min_inner_size(min.0, min.1)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .visible(false);
    if name == "pin" {
        b = b.always_on_top(true).skip_taskbar(true).resizable(true);
    } else {
        b = b.center();
    }
    let window = b.build()?;
    if name == "pin" {
        // Pinned shots should not end up in recordings either.
        crate::notch::exclude_from_capture(&window);
        let _ = window.set_size(LogicalSize::new(size.0, size.1));
    }
    window.show()?;
    window.set_focus()?;
    Ok(())
}
