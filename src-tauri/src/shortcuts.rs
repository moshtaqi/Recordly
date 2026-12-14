//! Global shortcuts from settings. A shortcut another app already owns is reported, not fatal:
//! the notch still opens by hover.

use std::str::FromStr;

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::app::{AppState, PickKind};

pub fn apply(app: &AppHandle) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let s = app.state::<AppState>().settings();
    let mut problems = vec![];

    match Shortcut::from_str(&s.shortcut) {
        Ok(sc) => {
            if let Err(e) = gs.on_shortcut(sc, |app, _, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                // While recording the shortcut stops; otherwise it opens or closes the notch.
                if app.state::<AppState>().is_recording() {
                    crate::app::finish(app.clone(), false);
                } else {
                    let _ = app.emit_to("notch", "notch://toggle", ());
                }
            }) {
                problems.push(format!("{} is taken by another app ({e})", s.shortcut));
            }
        }
        Err(e) => problems.push(format!("{} is not a valid shortcut ({e})", s.shortcut)),
    }

    match Shortcut::from_str(&s.screenshot_shortcut) {
        Ok(sc) => {
            if let Err(e) = gs.on_shortcut(sc, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    let app = app.clone();
                    // Off the shortcut's thread: opening windows from it can deadlock.
                    std::thread::spawn(move || {
                        let _ = crate::app::pick(&app, PickKind::Shot);
                    });
                }
            }) {
                problems.push(format!("{} is taken by another app ({e})", s.screenshot_shortcut));
            }
        }
        Err(e) => problems.push(format!("{} is not a valid shortcut ({e})", s.screenshot_shortcut)),
    }

    for p in problems {
        eprintln!("shortcut: {p}");
        let _ = app.emit("app://message", format!("Shortcut unavailable: {p}"));
    }
}
