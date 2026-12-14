//! Putting files and pictures on the Windows clipboard.
//!
//! A file goes on as CF_HDROP, the same thing Explorer's Copy does, so it pastes into chat apps,
//! mail and folders. A picture goes on as a DIB, which every image editor and chat box accepts.

use std::{mem::size_of, os::windows::ffi::OsStrExt, path::Path};

use anyhow::{bail, Context};
use windows::Win32::{
    Foundation::{GlobalFree, HANDLE, HGLOBAL},
    Graphics::Gdi::{BITMAPINFOHEADER, BI_RGB},
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
        Ole::{CF_DIB, CF_HDROP},
    },
    UI::Shell::DROPFILES,
};

struct Open;

impl Open {
    fn new() -> anyhow::Result<Self> {
        // Another app may hold the clipboard for a moment; try a few times.
        for _ in 0..10 {
            if unsafe { OpenClipboard(None) }.is_ok() {
                unsafe { EmptyClipboard()? };
                return Ok(Self);
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        bail!("the clipboard is busy")
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn put(format: u16, bytes: &[u8]) -> anyhow::Result<()> {
    unsafe {
        let mem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
        let ptr = GlobalLock(mem) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(Some(mem));
            bail!("could not lock clipboard memory");
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        let _ = GlobalUnlock(mem);
        if SetClipboardData(format as u32, Some(HANDLE(mem.0))).is_err() {
            let _ = GlobalFree(Some(mem));
            bail!("the clipboard refused the data");
        }
        // The clipboard owns the memory now.
    }
    Ok(())
}

pub fn copy_file(path: &str) -> anyhow::Result<()> {
    let path = Path::new(path);
    if !path.exists() {
        bail!("{} no longer exists", path.display());
    }
    let header = DROPFILES { pFiles: size_of::<DROPFILES>() as u32, fWide: true.into(), ..Default::default() };
    let mut bytes = unsafe { std::slice::from_raw_parts(&header as *const _ as *const u8, size_of::<DROPFILES>()) }.to_vec();
    // A double-NUL terminated list of wide strings.
    for unit in path.as_os_str().encode_wide().chain([0, 0]) {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    let _open = Open::new()?;
    put(CF_HDROP.0, &bytes)
}

/// Copies an RGBA picture.
pub fn copy_image(rgba: &[u8], width: u32, height: u32) -> anyhow::Result<()> {
    let header = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width as i32,
        // Negative height: rows top to bottom.
        biHeight: -(height as i32),
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        biSizeImage: width * height * 4,
        ..Default::default()
    };
    let mut bytes = unsafe { std::slice::from_raw_parts(&header as *const _ as *const u8, size_of::<BITMAPINFOHEADER>()) }.to_vec();
    bytes.reserve(rgba.len());
    for px in rgba.chunks_exact(4) {
        bytes.extend_from_slice(&[px[2], px[1], px[0], 255]);
    }
    let _open = Open::new().context("copying the picture")?;
    put(CF_DIB.0, &bytes)
}

#[tauri::command]
pub fn copy_image_file(path: String) -> Result<(), String> {
    let img = image::open(&path).map_err(|e| e.to_string())?.to_rgba8();
    copy_image(img.as_raw(), img.width(), img.height()).map_err(|e| e.to_string())
}

/// Puts plain text on the clipboard, as UTF-16 the way Windows apps expect it.
#[tauri::command]
pub fn copy_text(text: String) -> Result<(), String> {
    let mut wide: Vec<u16> = text.replace("\r\n", "\n").replace('\n', "\r\n").encode_utf16().collect();
    wide.push(0);
    let bytes: Vec<u8> = wide.iter().flat_map(|c| c.to_le_bytes()).collect();
    let _open = Open::new().map_err(|e| e.to_string())?;
    put(13, &bytes).map_err(|e| e.to_string()) // CF_UNICODETEXT
}
