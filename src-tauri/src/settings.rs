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
    pub hide_notch_when_idle: bool,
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
            hide_notch_when_idle: false,
            launch_at_login: false,
            cursor: true,
        }
    }
}

fn default_folder() -> PathBuf {
    let videos = std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_default().join("Videos");
    videos.join("Notch Recorder")
}

/// `%APPDATA%\Notch Recorder`, or NOTCH_RECORDER_HOME when set (tests use a throwaway folder).
pub fn data_dir() -> PathBuf {
    if let Some(home) = std::env::var_os("NOTCH_RECORDER_HOME") {
        return PathBuf::from(home);
    }
    std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_default().join("Notch Recorder")
}

pub fn load() -> Settings {
    let path = data_dir().join("settings.json");
    let mut s: Settings = std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    if s.folder.trim().is_empty() {
        s.folder = default_folder().to_string_lossy().into_owned();
    }
    if s.fps != 30 && s.fps != 60 {
        s.fps = 60;
    }
    s.countdown = s.countdown.min(10);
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
