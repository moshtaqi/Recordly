//! Reads the text in a screenshot with Windows' own recognizer (Windows.Media.Ocr). It runs on the
//! PC, needs no download and reads the languages already installed in Windows.

use serde::Serialize;
use windows::{
    core::HSTRING,
    Graphics::Imaging::BitmapDecoder,
    Media::Ocr::OcrEngine,
    Storage::{FileAccessMode, StorageFile},
    Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED},
};

#[derive(Serialize)]
pub struct Word {
    text: String,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[derive(Serialize)]
pub struct Line {
    text: String,
    words: Vec<Word>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    lines: Vec<Line>,
    /// The language it read in, such as "English (United States)".
    language: String,
    /// True when text runs right to left, as in Persian or Arabic.
    right_to_left: bool,
}

fn read(path: &str) -> windows::core::Result<Reading> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path))?.join()?;
    let stream = file.OpenAsync(FileAccessMode::Read)?.join()?;
    let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;
    let bitmap = decoder.GetSoftwareBitmapAsync()?.join()?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let result = engine.RecognizeAsync(&bitmap)?.join()?;

    let mut lines = vec![];
    for line in result.Lines()? {
        let mut words = vec![];
        for word in line.Words()? {
            let r = word.BoundingRect()?;
            words.push(Word { text: word.Text()?.to_string(), x: r.X, y: r.Y, w: r.Width, h: r.Height });
        }
        lines.push(Line { text: line.Text()?.to_string(), words });
    }
    let language = engine.RecognizerLanguage()?;
    let right_to_left = language.LayoutDirection().map(|d| d.0 == 1).unwrap_or(false);
    Ok(Reading { lines, language: language.DisplayName()?.to_string(), right_to_left })
}

/// Off the main thread: recognition can take a second on a large screenshot.
#[tauri::command]
pub async fn ocr_read(path: String) -> Result<Reading, String> {
    tauri::async_runtime::spawn_blocking(move || read(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Could not read the text: {}", e.message()))
}
