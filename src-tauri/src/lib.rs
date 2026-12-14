mod app;
mod audio;
mod clipboard;
mod displays;
mod files;
mod input;
mod notch;
mod recorder;
mod settings;
mod shortcuts;
mod shots;
mod timeline;
mod tray;
mod windows;

use std::sync::Arc;

use tauri::Manager;

pub fn run() {
    let notch_state = Arc::new(notch::NotchState::default());

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            // A second launch opens the notch of the one already running.
            let _ = tauri::Emitter::emit_to(app, "notch", "notch://toggle", ());
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(notch_state.clone())
        .manage(app::AppState::new())
        .invoke_handler(tauri::generate_handler![
            notch::notch_set_hit,
            notch::notch_pin,
            app::settings_get,
            app::settings_set,
            app::rec_pick,
            app::selector_info,
            app::selector_done,
            app::selector_cancel,
            app::rec_cancel,
            app::rec_pause,
            app::rec_resume,
            app::rec_mute,
            app::rec_stop,
            app::rec_discard,
            app::open_path,
            app::reveal_path,
            app::open_folder,
            app::copy_file,
            app::open_window,
            clipboard::copy_image_file,
            files::read_file,
            files::write_file,
            files::copy_png,
            files::sibling_name,
            files::file_exists,
            files::read_sidecar,
        ])
        .setup(move |app| {
            let window = app.get_webview_window("notch").expect("the notch window is declared in tauri.conf.json");
            notch::place(&window)?;
            notch::watch(app.handle().clone(), notch_state.clone());
            tray::create(app.handle())?;
            shortcuts::apply(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Notch Recorder failed to start")
        .run(|app, event| {
            // Quitting mid-recording saves the recording first.
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                let state = app.state::<app::AppState>();
                if state.is_recording() {
                    api.prevent_exit();
                    app::finish(app.clone(), false);
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        for _ in 0..300 {
                            std::thread::sleep(std::time::Duration::from_millis(100));
                            if !handle.state::<app::AppState>().is_busy() {
                                break;
                            }
                        }
                        handle.exit(0);
                    });
                }
            }
        });
}
