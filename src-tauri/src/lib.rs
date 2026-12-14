mod notch;
mod tray;

use std::sync::Arc;

use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub fn run() {
    let notch_state = Arc::new(notch::NotchState::default());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(notch_state.clone())
        .invoke_handler(tauri::generate_handler![notch::notch_set_hit, notch::notch_pin])
        .setup(move |app| {
            let window = app.get_webview_window("notch").expect("the notch window is declared in tauri.conf.json");
            notch::place(&window)?;
            notch::watch(app.handle().clone(), notch_state.clone());
            tray::create(app.handle())?;

            let toggle = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyR);
            // Another app may already own the shortcut. The notch still works by hover, so this is
            // reported, not fatal.
            if let Err(error) = app.global_shortcut().on_shortcut(toggle, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = app.emit_to("notch", "notch://toggle", ());
                }
            }) {
                eprintln!("shortcut unavailable: {error}");
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Notch Recorder failed to start");
}
