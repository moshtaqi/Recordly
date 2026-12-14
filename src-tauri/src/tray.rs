use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show the bar", true, None::<&str>)?;
    let library = MenuItem::with_id(app, "library", "Recordings…", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
    let folder = MenuItem::with_id(app, "folder", "Open recordings folder", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Notch Recorder", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &PredefinedMenuItem::separator(app)?, &library, &settings, &folder, &PredefinedMenuItem::separator(app)?, &quit])?;

    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("the bundle declares an icon"))
        .tooltip("Notch Recorder")
        .menu(&menu)
        // A left click brings the bar back; the right click keeps the menu.
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                let _ = tray.app_handle().emit_to("notch", "notch://show", ());
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                let _ = app.emit_to("notch", "notch://show", ());
            }
            "library" => {
                let _ = crate::windows::open(app, "library", None);
            }
            "settings" => {
                let _ = crate::windows::open(app, "settings", None);
            }
            "folder" => {
                let state = app.state::<crate::app::AppState>();
                let _ = crate::app::open_folder(state);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}
