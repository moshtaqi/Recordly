//! The recordings folder as a library, moving files to the Recycle Bin, and starting at login.

use std::{os::windows::ffi::OsStrExt, path::Path, time::UNIX_EPOCH};

use serde::Serialize;
use tauri::State;
use windows::{
    core::{w, PCWSTR},
    Win32::{
        System::Registry::{RegDeleteKeyValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ},
        UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW},
    },
};

use crate::app::AppState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    path: String,
    name: String,
    kind: &'static str,
    bytes: u64,
    /// Milliseconds since 1970.
    modified: u64,
    /// A thumbnail saved when it was recorded, if there is one.
    thumb: Option<String>,
    edited: bool,
}

pub fn thumb_for(video: &Path) -> std::path::PathBuf {
    let stem = video.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    crate::settings::data_dir().join("thumbs").join(format!("{stem}.png"))
}

#[tauri::command]
pub async fn list_media(state: State<'_, AppState>) -> Result<Vec<MediaItem>, String> {
    let folder = state.settings().folder;
    let Ok(entries) = std::fs::read_dir(&folder) else { return Ok(vec![]) };
    let mut items: Vec<MediaItem> = entries
        .filter_map(Result::ok)
        .filter_map(|e| {
            let path = e.path();
            let ext = path.extension()?.to_string_lossy().to_lowercase();
            let kind = match ext.as_str() {
                "mp4" => "video",
                "gif" => "gif",
                "png" | "jpg" | "jpeg" => "image",
                _ => return None,
            };
            let meta = e.metadata().ok()?;
            let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
            let thumb = (kind == "video").then(|| thumb_for(&path)).filter(|t| t.exists()).map(|t| t.to_string_lossy().into_owned());
            let edited = path.with_extension("edit.json").exists();
            Some(MediaItem {
                name: path.file_name()?.to_string_lossy().into_owned(),
                path: path.to_string_lossy().into_owned(),
                kind,
                bytes: meta.len(),
                modified,
                thumb,
                edited,
            })
        })
        .collect();
    items.sort_by_key(|it| std::cmp::Reverse(it.modified));
    Ok(items)
}

fn wide_list(paths: &[&Path]) -> Vec<u16> {
    let mut out = vec![];
    for p in paths {
        out.extend(p.as_os_str().encode_wide());
        out.push(0);
    }
    out.push(0);
    out
}

/// Moves a recording, and the small files that go with it, to the Recycle Bin.
#[tauri::command]
pub async fn trash_media(path: String) -> Result<(), String> {
    let main = Path::new(&path);
    let extras = [main.with_extension("input.json"), main.with_extension("edit.json")];
    let mut list: Vec<&Path> = vec![main];
    list.extend(extras.iter().filter(|p| p.exists()).map(|p| p.as_path()));
    let from = wide_list(&list);
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI).0 as u16,
        ..Default::default()
    };
    let result = unsafe { SHFileOperationW(&mut op) };
    if result != 0 || op.fAnyOperationsAborted.as_bool() {
        return Err(format!("Could not move it to the Recycle Bin (code {result})"));
    }
    let _ = std::fs::remove_file(thumb_for(main));
    Ok(())
}

const RUN_KEY: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const VALUE: PCWSTR = w!("Recordly");
/// The name it used before it was renamed, removed so it never starts twice.
const OLD_VALUE: PCWSTR = w!("Notch Recorder");

/// Adds or removes this app from the current user's startup programs.
pub fn set_launch_at_login(enabled: bool) -> Result<(), String> {
    unsafe {
        let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN_KEY, OLD_VALUE);
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let value: Vec<u16> = format!("\"{}\" --background", exe.display()).encode_utf16().chain([0]).collect();
            let r = RegSetKeyValueW(HKEY_CURRENT_USER, RUN_KEY, VALUE, REG_SZ.0, Some(value.as_ptr() as *const _), (value.len() * 2) as u32);
            if r.is_err() {
                return Err(format!("Could not turn on start at login ({r:?})"));
            }
        } else {
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN_KEY, VALUE);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().set_title("Where should recordings go?").pick_folder(move |f| {
        let _ = tx.send(f);
    });
    rx.recv().ok().flatten().and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}
