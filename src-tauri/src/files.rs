//! Moving file bytes between the windows and the disk. Pictures are read as bytes rather than
//! through asset URLs so the canvas that edits them is never "tainted" and can always export.

use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request, Response};

fn header_path(request: &Request<'_>) -> Result<PathBuf, String> {
    let raw = request.headers().get("x-path").ok_or("no path given")?.to_str().map_err(|e| e.to_string())?;
    let decoded = percent_decode(raw);
    Ok(PathBuf::from(decoded))
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("expected raw bytes".into()),
    }
}

#[tauri::command]
pub async fn read_file(path: String) -> Result<Response, String> {
    std::fs::read(&path).map(Response::new).map_err(|e| format!("Could not open {}: {e}", Path::new(&path).display()))
}

/// Writes beside the target and swaps it in, so a failed export never leaves half a file.
#[tauri::command]
pub async fn write_file(request: Request<'_>) -> Result<(), String> {
    let path = header_path(&request)?;
    let bytes = body(&request)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("part");
    std::fs::write(&tmp, &bytes).map_err(|e| format!("Could not save: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Could not save: {e}"))
}

/// Puts a PNG (sent as bytes) on the clipboard as a picture.
#[tauri::command]
pub async fn copy_png(request: Request<'_>) -> Result<(), String> {
    let bytes = body(&request)?;
    let img = image::load_from_memory(&bytes).map_err(|e| e.to_string())?.to_rgba8();
    crate::clipboard::copy_image(img.as_raw(), img.width(), img.height()).map_err(|e| e.to_string())
}

/// A free name beside `path`: "Shot.png" → "Shot (marked up).png", then "(marked up 2)" and on.
#[tauri::command]
pub fn sibling_name(path: String, suffix: String, ext: String) -> String {
    let p = Path::new(&path);
    let dir = p.parent().unwrap_or(Path::new("."));
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut n = 1;
    loop {
        let label = if n == 1 { suffix.clone() } else { format!("{suffix} {n}") };
        let candidate = dir.join(format!("{stem} ({label}).{ext}"));
        if !candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
        n += 1;
    }
}

#[tauri::command]
pub fn file_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
pub fn read_sidecar(path: String) -> Option<serde_json::Value> {
    let sidecar = crate::app::sidecar_path(Path::new(&path));
    std::fs::read_to_string(sidecar).ok().and_then(|t| serde_json::from_str(&t).ok())
}
