//! The controller: what the app is doing, and every command the windows can send.
//!
//! idle → selecting (overlay on each monitor) → countdown → recording ⇄ paused → saving → idle

use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder};

use crate::{
    audio::Mixer,
    displays::{self, MonitorInfo, WindowInfo},
    input::InputLog,
    recorder::{Options, Recording, Source},
    settings::{self, Settings},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Idle,
    Selecting,
    Countdown,
    Recording,
    Paused,
    Saving,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecState {
    phase: Phase,
    elapsed_ms: u64,
    countdown: u32,
    mic_on: bool,
    mic_muted: bool,
    target: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedItem {
    kind: &'static str,
    path: String,
    thumb: String,
    width: u32,
    height: u32,
    duration_ms: Option<u64>,
    bytes: u64,
}

/// What the overlay is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PickKind {
    Screen,
    Region,
    Window,
    Shot,
}

struct Active {
    recording: Recording,
    input: Option<InputLog>,
    width: u32,
    height: u32,
    /// Top-left of the recorded area on the desktop, to place clicks inside the video.
    origin: (i32, i32),
    thumbnail: PathBuf,
}

pub struct AppState {
    settings: Mutex<Settings>,
    phase: Mutex<Phase>,
    pick: Mutex<Option<PickKind>>,
    active: Mutex<Option<Active>>,
    cancel_countdown: Mutex<Arc<AtomicBool>>,
    countdown: Mutex<u32>,
    target_label: Mutex<Option<String>>,
    mic_muted: AtomicBool,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            settings: Mutex::new(settings::load()),
            phase: Mutex::new(Phase::Idle),
            pick: Mutex::new(None),
            active: Mutex::new(None),
            cancel_countdown: Mutex::new(Arc::new(AtomicBool::new(false))),
            countdown: Mutex::new(0),
            target_label: Mutex::new(None),
            mic_muted: AtomicBool::new(false),
        }
    }

    pub fn settings(&self) -> Settings {
        self.settings.lock().clone()
    }

    pub fn is_recording(&self) -> bool {
        matches!(*self.phase.lock(), Phase::Recording | Phase::Paused)
    }

    pub fn is_busy(&self) -> bool {
        !matches!(*self.phase.lock(), Phase::Idle)
    }

    fn snapshot(&self) -> RecState {
        let phase = *self.phase.lock();
        let active = self.active.lock();
        let (elapsed, mic_on) = active
            .as_ref()
            .map(|a| (a.recording.control.timeline.elapsed().as_millis() as u64, a.recording.has_mic()))
            .unwrap_or((0, false));
        RecState {
            phase,
            elapsed_ms: elapsed,
            countdown: *self.countdown.lock(),
            mic_on,
            mic_muted: self.mic_muted.load(Ordering::Relaxed),
            target: self.target_label.lock().clone(),
        }
    }
}

fn set_phase(app: &AppHandle, phase: Phase) {
    let state = app.state::<AppState>();
    *state.phase.lock() = phase;
    let _ = app.emit("rec://state", state.snapshot());
}

fn notify(app: &AppHandle, message: impl Into<String>) {
    let _ = app.emit("app://message", message.into());
}

// --- Settings ---------------------------------------------------------------------------------

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> Settings {
    state.settings()
}

#[tauri::command]
pub fn settings_set(app: AppHandle, state: State<'_, AppState>, settings: Settings) -> Result<(), String> {
    let before = state.settings();
    if before.launch_at_login != settings.launch_at_login {
        crate::media::set_launch_at_login(settings.launch_at_login)?;
    }
    settings::save(&settings).map_err(|e| format!("Could not save settings: {e}"))?;
    *state.settings.lock() = settings.clone();
    let _ = app.emit("settings://changed", settings);
    crate::shortcuts::reapply(&app);
    Ok(())
}

// --- Picking what to record -------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectorInfo {
    kind: PickKind,
    monitor: MonitorInfo,
    /// Windows visible on this monitor, front to back, in this overlay's CSS pixels.
    windows: Vec<WindowInfo>,
    /// A still of the monitor for screenshots, so the selection is made on a frozen picture.
    still: Option<String>,
}

/// Window creation deadlocks inside a synchronous command on Windows, so this one is async.
#[tauri::command]
pub async fn rec_pick(app: AppHandle, kind: PickKind) -> Result<(), String> {
    pick(&app, kind)
}

pub fn pick(app: &AppHandle, kind: PickKind) -> Result<(), String> {
    let app = app.clone();
    let state = app.state::<AppState>();
    if state.is_busy() {
        return Ok(());
    }
    let monitors = displays::monitors();
    // One monitor and "Screen": nothing to choose.
    if kind == PickKind::Screen && monitors.len() == 1 {
        let m = monitors[0].clone();
        return begin(app, Choice::Monitor { index: m.index });
    }
    *state.pick.lock() = Some(kind);
    set_phase(&app, Phase::Selecting);
    if kind == PickKind::Shot {
        crate::shots::freeze(&monitors);
    }
    for m in &monitors {
        open_selector(&app, m).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn open_selector(app: &AppHandle, m: &MonitorInfo) -> tauri::Result<()> {
    let label = format!("selector-{}", m.index);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.close();
    }
    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Choose what to record")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .build()?;
    window.set_position(PhysicalPosition::new(m.x, m.y))?;
    window.set_size(PhysicalSize::new(m.width as u32, m.height as u32))?;
    crate::notch::exclude_from_capture(&window);
    window.show()?;
    window.set_focus()?;
    Ok(())
}

fn close_selectors(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("selector-") {
            let _ = w.close();
        }
    }
}

#[tauri::command]
pub fn selector_info(state: State<'_, AppState>, window: tauri::WebviewWindow) -> Result<SelectorInfo, String> {
    let index: usize = window.label().trim_start_matches("selector-").parse().map_err(|_| "not a selector")?;
    let monitor = displays::monitors().into_iter().find(|m| m.index == index).ok_or("monitor not found")?;
    let kind = state.pick.lock().unwrap_or(PickKind::Region);
    let windows = if matches!(kind, PickKind::Window | PickKind::Shot) {
        displays::windows()
            .into_iter()
            .filter(|w| {
                let (cx, cy) = (w.x + w.width / 2, w.y + w.height / 2);
                monitor.contains(cx, cy)
            })
            .map(|w| WindowInfo {
                x: ((w.x - monitor.x) as f64 / monitor.scale).round() as i32,
                y: ((w.y - monitor.y) as f64 / monitor.scale).round() as i32,
                width: (w.width as f64 / monitor.scale).round() as i32,
                height: (w.height as f64 / monitor.scale).round() as i32,
                ..w
            })
            .collect()
    } else {
        vec![]
    };
    let still = (kind == PickKind::Shot).then(|| crate::shots::still_path(index).to_string_lossy().into_owned());
    Ok(SelectorInfo { kind, monitor, windows, still })
}

/// What the person chose in an overlay. Region coordinates are physical pixels relative to the
/// monitor's top-left.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Choice {
    Monitor { index: usize },
    Region { index: usize, x: i32, y: i32, width: i32, height: i32 },
    Window { hwnd: isize, title: String },
}

#[tauri::command]
pub fn selector_done(app: AppHandle, state: State<'_, AppState>, choice: Choice) -> Result<(), String> {
    close_selectors(&app);
    let kind = state.pick.lock().take();
    if kind == Some(PickKind::Shot) {
        set_phase(&app, Phase::Idle);
        return crate::shots::take(&app, choice);
    }
    begin(app, choice)
}

#[tauri::command]
pub fn selector_cancel(app: AppHandle, state: State<'_, AppState>) {
    close_selectors(&app);
    *state.pick.lock() = None;
    set_phase(&app, Phase::Idle);
}

// --- Recording --------------------------------------------------------------------------------

fn even(v: i32) -> u32 {
    (v.max(2) as u32) & !1
}

fn begin(app: AppHandle, choice: Choice) -> Result<(), String> {
    let monitors = displays::monitors();
    let (source, width, height, origin, label) = match &choice {
        Choice::Monitor { index } => {
            let m = monitors.iter().find(|m| m.index == *index).ok_or("That display is no longer connected.")?;
            let label = if monitors.len() > 1 { format!("Display {}", m.index + 1) } else { "Full screen".into() };
            (Source::Monitor { handle: m.handle }, even(m.width), even(m.height), (m.x, m.y), label)
        }
        Choice::Region { index, x, y, width, height } => {
            let m = monitors.iter().find(|m| m.index == *index).ok_or("That display is no longer connected.")?;
            let (x, y) = ((*x).clamp(0, m.width - 2), (*y).clamp(0, m.height - 2));
            let (w, h) = (even((*width).min(m.width - x)), even((*height).min(m.height - y)));
            if w < 32 || h < 32 {
                return Err("That area is too small to record.".into());
            }
            (
                Source::Region { handle: m.handle, x: x as u32, y: y as u32, width: w, height: h },
                w,
                h,
                (m.x + x, m.y + y),
                format!("Region · {w} × {h}"),
            )
        }
        Choice::Window { hwnd, title } => {
            let w = displays::windows().into_iter().find(|w| w.hwnd == *hwnd).ok_or("That window has closed.")?;
            (Source::Window { hwnd: *hwnd }, even(w.width), even(w.height), (w.x, w.y), title.clone())
        }
    };

    let state = app.state::<AppState>();
    *state.target_label.lock() = Some(label);
    let cancel = Arc::new(AtomicBool::new(false));
    *state.cancel_countdown.lock() = cancel.clone();
    let seconds = state.settings().countdown;

    thread::spawn(move || {
        let state = app.state::<AppState>();
        for n in (1..=seconds).rev() {
            *state.countdown.lock() = n;
            set_phase(&app, Phase::Countdown);
            thread::sleep(Duration::from_secs(1));
            if cancel.load(Ordering::SeqCst) {
                *state.countdown.lock() = 0;
                set_phase(&app, Phase::Idle);
                return;
            }
        }
        *state.countdown.lock() = 0;
        if let Err(error) = start(&app, source, width, height, origin) {
            notify(&app, error);
            set_phase(&app, Phase::Idle);
        }
    });
    Ok(())
}

fn recording_name(folder: &Path) -> PathBuf {
    let stamp = chrono::Local::now().format("Recording %Y-%m-%d at %H.%M.%S");
    let mut path = folder.join(format!("{stamp}.mp4"));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{stamp} ({n}).mp4"));
        n += 1;
    }
    path
}

fn start(app: &AppHandle, source: Source, width: u32, height: u32, origin: (i32, i32)) -> Result<(), String> {
    let state = app.state::<AppState>();
    let s = state.settings();
    let folder = PathBuf::from(&s.folder);
    std::fs::create_dir_all(&folder).map_err(|e| format!("Could not create the recordings folder: {e}"))?;
    let path = recording_name(&folder);

    let (mixer, problems) = Mixer::open(s.system_audio, s.mic);
    for p in problems {
        notify(app, format!("{p}. Recording without it."));
    }
    state.mic_muted.store(false, Ordering::Relaxed);

    let thumbnail = crate::media::thumb_for(&path);
    let recording = Recording::start(
        source,
        Options { path, fps: s.fps, cursor: s.cursor, width, height, mixer, thumbnail: thumbnail.clone() },
    )
    .map_err(|e| e.to_string())?;

    let input = s.show_input.then(|| InputLog::start(recording.control.clone()));
    *state.active.lock() = Some(Active { recording, input, width, height, origin, thumbnail });
    set_phase(app, Phase::Recording);
    Ok(())
}

#[tauri::command]
pub fn rec_cancel(state: State<'_, AppState>) {
    state.cancel_countdown.lock().store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn rec_pause(app: AppHandle, state: State<'_, AppState>) {
    if let Some(a) = state.active.lock().as_ref() {
        a.recording.control.pause();
    }
    set_phase(&app, Phase::Paused);
}

#[tauri::command]
pub fn rec_resume(app: AppHandle, state: State<'_, AppState>) {
    if let Some(a) = state.active.lock().as_ref() {
        a.recording.control.resume();
    }
    set_phase(&app, Phase::Recording);
}

#[tauri::command]
pub fn rec_mute(app: AppHandle, state: State<'_, AppState>, muted: bool) {
    if let Some(a) = state.active.lock().as_ref() {
        a.recording.set_mic_muted(muted);
    }
    state.mic_muted.store(muted, Ordering::Relaxed);
    let _ = app.emit("rec://state", state.snapshot());
}

#[tauri::command]
pub fn rec_stop(app: AppHandle) {
    finish(app, false);
}

#[tauri::command]
pub fn rec_discard(app: AppHandle) {
    finish(app, true);
}

/// Stops the recording on a worker thread; finishing the file can take a moment.
pub fn finish(app: AppHandle, discard: bool) {
    let state = app.state::<AppState>();
    let Some(active) = state.active.lock().take() else { return };
    set_phase(&app, Phase::Saving);

    thread::spawn(move || {
        let Active { recording, input, width, height, origin, thumbnail } = active;
        let path = recording.path.clone();
        let events = input.map(InputLog::finish).unwrap_or_default();
        let result = recording.finish();

        if discard {
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_file(&thumbnail);
            set_phase(&app, Phase::Idle);
            return;
        }

        match result {
            Ok(length) => {
                if !events.is_empty() {
                    let sidecar = serde_json::json!({
                        "version": 1,
                        "origin": { "x": origin.0, "y": origin.1 },
                        "size": { "width": width, "height": height },
                        "events": events,
                    });
                    let _ = std::fs::write(sidecar_path(&path), serde_json::to_vec(&sidecar).unwrap_or_default());
                }
                let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                *app.state::<AppState>().target_label.lock() = None;
                set_phase(&app, Phase::Idle);
                let _ = app.emit(
                    "rec://saved",
                    SavedItem {
                        kind: "video",
                        path: path.to_string_lossy().into_owned(),
                        thumb: thumbnail.to_string_lossy().into_owned(),
                        width,
                        height,
                        duration_ms: Some(length.as_millis() as u64),
                        bytes,
                    },
                );
            }
            Err(error) => {
                notify(&app, format!("The recording could not be saved: {error}"));
                set_phase(&app, Phase::Idle);
            }
        }
    });
}

/// `clip.mp4` → `clip.input.json`, where clicks and keys are kept.
pub fn sidecar_path(video: &Path) -> PathBuf {
    video.with_extension("input.json")
}

// --- Files and windows --------------------------------------------------------------------------

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_folder(state: State<'_, AppState>) -> Result<(), String> {
    let folder = state.settings().folder;
    let _ = std::fs::create_dir_all(&folder);
    tauri_plugin_opener::open_path(folder, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn copy_file(path: String) -> Result<(), String> {
    crate::clipboard::copy_file(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_window(app: AppHandle, name: String, path: Option<String>) -> Result<(), String> {
    crate::windows::open(&app, &name, path.as_deref()).map_err(|e| e.to_string())
}
