mod app;
mod audio;
mod clipboard;
mod displays;
mod files;
mod input;
mod media;
mod notch;
mod ocr;
mod recorder;
mod settings;
mod shortcuts;
mod syskeys;
mod shots;
mod timeline;
mod tray;
mod windows;

use std::sync::Arc;

use tauri::{Emitter, Manager};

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
            notch::notch_work_area,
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
            media::list_media,
            media::trash_media,
            media::pick_folder,
            media::app_version,
            ocr::ocr_read,
            clipboard::copy_text,
        ])
        .setup(move |app| {
            let window = app.get_webview_window("notch").expect("the notch window is declared in tauri.conf.json");
            notch::place(&window, &notch_state)?;
            notch::watch(app.handle().clone(), notch_state.clone());
            tray::create(app.handle())?;
            let problems = shortcuts::apply(app.handle());
            syskeys::start(app.handle().clone(), app.state::<app::AppState>().settings().system_keys);
            // `--markup <picture>` opens a picture straight into markup.
            let args: Vec<String> = std::env::args().collect();
            if let Some(i) = args.iter().position(|a| a == "--markup") {
                if let Some(path) = args.get(i + 1).cloned() {
                    let handle = app.handle().clone();
                    std::thread::spawn(move || {
                        let _ = windows::open(&handle, "markup", Some(&path));
                    });
                }
            }
            // Messages wait until the notch page is listening. The first run also says where the app lives,
            // and saving settings marks it as seen.
            let first_run = !settings::data_dir().join("settings.json").exists() && !std::env::args().any(|a| a == "--background");
            if first_run || !problems.is_empty() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1400));
                    let s = handle.state::<app::AppState>().settings();
                    let text = if first_run {
                        let _ = settings::save(&s);
                        if problems.iter().any(|p| p.starts_with(&s.shortcut.replace('+', " + "))) {
                            "Recordly is ready. Point at the small bar at the edge of the screen to open it.".to_string()
                        } else {
                            format!("Recordly is ready. Point at the small bar at the edge of the screen, or press {}.", s.shortcut.replace('+', " + "))
                        }
                    } else {
                        problems.join(" ")
                    };
                    let _ = handle.emit("app://message", text);
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Recordly failed to start")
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
