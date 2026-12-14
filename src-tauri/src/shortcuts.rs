//! Global shortcuts from settings. A shortcut another app already owns is reported, not fatal:
//! the notch still opens by hover.

use std::str::FromStr;

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::app::{AppState, PickKind};

/// Registers both shortcuts and returns a plain sentence for each one that could not be used.
pub fn apply(app: &AppHandle) -> Vec<String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let s = app.state::<AppState>().settings();
    crate::syskeys::set_enabled(s.system_keys);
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
                { eprintln!("shortcut {}: {e}", s.shortcut); problems.push(format!("{} is already used by another app, so open the notch by pointing at it, or pick another shortcut in Settings.", s.shortcut.replace('+', " + "))); }
            }
        }
        Err(_) => problems.push(format!("{} is not a shortcut this app can use. Pick another in Settings.", s.shortcut)),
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
                { eprintln!("shortcut {}: {e}", s.screenshot_shortcut); problems.push(format!("{} is already used by another app. Pick another screenshot shortcut in Settings.", s.screenshot_shortcut.replace('+', " + "))); }
            }
        }
        Err(_) => problems.push(format!("{} is not a shortcut this app can use. Pick another in Settings.", s.screenshot_shortcut)),
    }

    problems
}

/// Re-applies the shortcuts after a settings change and says straight away if one is taken.
pub fn reapply(app: &AppHandle) {
    for p in apply(app) {
        let _ = app.emit("app://message", p);
    }
}
