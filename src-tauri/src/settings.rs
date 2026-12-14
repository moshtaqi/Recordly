use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub folder: String,
    pub fps: u32,
    pub mic: bool,
    pub system_audio: bool,
    pub show_input: bool,
    pub countdown: u32,
    pub shortcut: String,
    pub screenshot_shortcut: String,
    /// Print Screen, Win+Shift+S and Win+Shift+R open this app instead of Windows' own tools.
    pub system_keys: bool,
    /// How the bar rests: "pill" (a small pill), "hidden" (shortcut or tray only) or "open" (menu stays out).
    pub bar_mode: String,
    /// The screen edge the bar is docked to: "top", "bottom", "left" or "right".
    pub dock_edge: String,
    /// Where along that edge, from 0 (left or top) to 1 (right or bottom).
    pub dock_offset: f64,
    pub launch_at_login: bool,
    pub cursor: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            folder: default_folder().to_string_lossy().into_owned(),
            fps: 60,
            mic: false,
            system_audio: true,
            show_input: true,
            countdown: 3,
            shortcut: "Alt+Shift+N".into(),
            screenshot_shortcut: "Alt+Shift+S".into(),
            system_keys: true,
            bar_mode: "pill".into(),
            dock_edge: "bottom".into(),
            dock_offset: 0.5,
            launch_at_login: false,
            cursor: true,
        }
    }
}

fn default_folder() -> PathBuf {
    let videos = std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_default().join("Videos");
    videos.join("Recordly")
}

/// `%APPDATA%\Recordly`, or NOTCH_RECORDER_HOME when set (tests use a throwaway folder). Settings
/// from before the rename (`%APPDATA%\Notch Recorder`) are moved over the first time.
pub fn data_dir() -> PathBuf {
    if let Some(home) = std::env::var_os("NOTCH_RECORDER_HOME") {
        return PathBuf::from(home);
    }
    let roaming = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_default();
    let dir = roaming.join("Recordly");
    let old = roaming.join("Notch Recorder");
    if !dir.exists() && old.exists() {
        let _ = std::fs::rename(&old, &dir);
    }
    dir
}

pub fn load() -> Settings {
    let path = data_dir().join("settings.json");
    let mut s: Settings = std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(t.trim_start_matches('\u{feff}')).ok()).unwrap_or_default();
    if s.folder.trim().is_empty() {
        s.folder = default_folder().to_string_lossy().into_owned();
    }
    if s.fps != 30 && s.fps != 60 {
        s.fps = 60;
    }
    s.countdown = s.countdown.min(10);
    if !["pill", "hidden", "open"].contains(&s.bar_mode.as_str()) {
        s.bar_mode = "pill".into();
    }
    if !["top", "bottom", "left", "right"].contains(&s.dock_edge.as_str()) {
        s.dock_edge = "bottom".into();
    }
    s.dock_offset = if s.dock_offset.is_finite() { s.dock_offset.clamp(0.0, 1.0) } else { 0.5 };
    s
}

pub fn save(settings: &Settings) -> std::io::Result<()> {
    let dir = data_dir();
    std::fs::create_dir_all(&dir)?;
    // Write beside and swap in, so a crash mid-write never leaves a half file.
    let tmp = dir.join("settings.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(settings)?)?;
    std::fs::rename(tmp, dir.join("settings.json"))
}
