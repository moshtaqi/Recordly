//! Screenshots. Each monitor is photographed the moment Screenshot is chosen, and the selection
//! is made on that frozen picture, so menus and hover states stay exactly as they were.

use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject,
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, SRCCOPY,
};

use crate::{
    app::{AppState, Choice},
    displays::{self, MonitorInfo},
    settings,
};

pub fn still_path(index: usize) -> PathBuf {
    settings::data_dir().join("stills").join(format!("{index}.png"))
}

/// Physical pixels of a desktop rectangle as RGBA.
fn grab(x: i32, y: i32, w: i32, h: i32) -> anyhow::Result<image::RgbaImage> {
    unsafe {
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(mem, bmp.into());
        let ok = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY | CAPTUREBLT);

        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w * h * 4) as usize];
        let lines = GetDIBits(mem, bmp, 0, h as u32, Some(buf.as_mut_ptr() as *mut _), &mut info, DIB_RGB_COLORS);

        SelectObject(mem, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);

        ok?;
        if lines == 0 {
            anyhow::bail!("could not read the screen");
        }
        for px in buf.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }
        image::RgbaImage::from_raw(w as u32, h as u32, buf).ok_or_else(|| anyhow::anyhow!("bad screen size"))
    }
}

/// Photographs every monitor before the overlays appear.
pub fn freeze(monitors: &[MonitorInfo]) {
    for m in monitors {
        let path = still_path(m.index);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(img) = grab(m.x, m.y, m.width, m.height) {
            // Fast settings: this happens while the person waits for the overlay.
            let file = std::fs::File::create(&path);
            if let Ok(file) = file {
                let encoder = image::codecs::png::PngEncoder::new_with_quality(
                    std::io::BufWriter::new(file),
                    image::codecs::png::CompressionType::Fast,
                    image::codecs::png::FilterType::NoFilter,
                );
                let _ = img.write_with_encoder(encoder);
            }
        }
    }
}

fn shot_name(folder: &std::path::Path) -> PathBuf {
    let stamp = chrono::Local::now().format("Screenshot %Y-%m-%d at %H.%M.%S");
    let mut path = folder.join(format!("{stamp}.png"));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{stamp} ({n}).png"));
        n += 1;
    }
    path
}

/// Cuts the chosen area out of the frozen picture, saves it, copies it and shows the saved card.
pub fn take(app: &AppHandle, choice: Choice) -> Result<(), String> {
    let monitors = displays::monitors();
    let (index, x, y, w, h) = match choice {
        Choice::Monitor { index } => {
            let m = monitors.iter().find(|m| m.index == index).ok_or("display not found")?;
            (index, 0, 0, m.width, m.height)
        }
        Choice::Region { index, x, y, width, height } => (index, x, y, width, height),
        Choice::Window { hwnd, .. } => {
            let w = displays::windows().into_iter().find(|w| w.hwnd == hwnd).ok_or("That window has closed.")?;
            let (cx, cy) = (w.x + w.width / 2, w.y + w.height / 2);
            let m = monitors.iter().find(|m| m.contains(cx, cy)).ok_or("display not found")?;
            (m.index, w.x - m.x, w.y - m.y, w.width, w.height)
        }
    };

    let still = image::open(still_path(index)).map_err(|e| format!("The screen picture is missing: {e}"))?.to_rgba8();
    let x = x.clamp(0, still.width() as i32 - 1) as u32;
    let y = y.clamp(0, still.height() as i32 - 1) as u32;
    let w = (w.max(1) as u32).min(still.width() - x);
    let h = (h.max(1) as u32).min(still.height() - y);
    let cut = image::imageops::crop_imm(&still, x, y, w, h).to_image();

    let folder = PathBuf::from(app.state::<AppState>().settings().folder);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = shot_name(&folder);
    cut.save(&path).map_err(|e| format!("Could not save the screenshot: {e}"))?;
    let _ = crate::clipboard::copy_image(cut.as_raw(), w, h);

    for m in &monitors {
        let _ = std::fs::remove_file(still_path(m.index));
    }
    let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let path = path.to_string_lossy().into_owned();
    let _ = app.emit(
        "rec://saved",
        serde_json::json!({ "kind": "image", "path": path, "thumb": path, "width": w, "height": h, "bytes": bytes }),
    );
    Ok(())
}
