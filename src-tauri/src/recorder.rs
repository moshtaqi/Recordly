//! One recording: Windows Graphics Capture frames, cropped on the GPU and encoded by Media
//! Foundation to H.264 + AAC in an MP4, with the mixed audio track alongside.

use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicI64, Ordering},
        Arc,
    },
    time::Duration,
};

use parking_lot::Mutex;
use windows_capture::{
    capture::{CaptureControl, Context, GraphicsCaptureApiHandler},
    encoder::{AudioSettingsBuilder, ContainerSettingsBuilder, VideoEncoder, VideoSettingsBuilder, VideoSettingsSubType},
    frame::Frame,
    graphics_capture_api::InternalCaptureControl,
    monitor::Monitor,
    settings::{
        ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings, MinimumUpdateIntervalSettings,
        SecondaryWindowSettings, Settings,
    },
    window::Window,
};

use crate::{audio::Mixer, timeline::Timeline};

/// What to record, in physical pixels.
#[derive(Clone, Debug)]
pub enum Source {
    Monitor { handle: isize },
    /// A rectangle inside one monitor, relative to that monitor's top-left corner.
    Region { handle: isize, x: u32, y: u32, width: u32, height: u32 },
    Window { hwnd: isize },
}

pub struct Options {
    pub path: PathBuf,
    pub fps: u32,
    pub cursor: bool,
    pub width: u32,
    pub height: u32,
    pub mixer: Option<Mixer>,
    /// Where to write a small preview picture once the first frames arrive.
    pub thumbnail: PathBuf,
}

/// Shared between the capture thread and the commands that steer it.
#[derive(Default)]
pub struct Control {
    pub paused: AtomicBool,
    /// Paused time (100 ns ticks) the encoder still has to skip at the next frame.
    pending_shift: AtomicI64,
    pub timeline: Timeline,
}

impl Control {
    pub fn pause(&self) {
        if !self.paused.swap(true, Ordering::SeqCst) {
            self.timeline.pause();
        }
    }

    pub fn resume(&self) {
        if self.paused.swap(false, Ordering::SeqCst) {
            // The encoder skips exactly the time spent paused, measured on the same clock.
            let ticks = self.timeline.current_pause().map_or(0, |d| (d.as_nanos() / 100) as i64);
            self.timeline.resume();
            self.pending_shift.fetch_add(ticks, Ordering::SeqCst);
        }
    }
}

struct Handler {
    encoder: Option<VideoEncoder>,
    mixer: Option<Mixer>,
    control: Arc<Control>,
    interval: i64,
    last: Option<i64>,
    thumbnail: Option<PathBuf>,
    frames: u64,
    crop: Option<(u32, u32, u32, u32)>,
}

type Flags = (Mutex<Option<Options>>, Arc<Control>, Option<(u32, u32, u32, u32)>);

impl GraphicsCaptureApiHandler for Handler {
    type Flags = Arc<Flags>;
    type Error = anyhow::Error;

    fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
        let (options, control, crop) = &*ctx.flags;
        let options = options.lock().take().ok_or_else(|| anyhow::anyhow!("recording options were already used"))?;

        // Roughly 0.1 bits per pixel per frame: crisp text without huge files.
        let bitrate = ((options.width as f64 * options.height as f64 * options.fps as f64 * 0.1) as u32).clamp(4_000_000, 60_000_000);
        let video = VideoSettingsBuilder::new(options.width, options.height)
            .sub_type(VideoSettingsSubType::H264)
            .frame_rate(options.fps)
            .bitrate(bitrate);
        let audio = AudioSettingsBuilder::new()
            .sample_rate(crate::audio::RATE)
            .channel_count(crate::audio::CHANNELS)
            .bit_per_sample(16)
            .bitrate(192_000)
            .disabled(options.mixer.is_none());
        let mut encoder = VideoEncoder::new(video, audio, ContainerSettingsBuilder::new(), &options.path)?;
        if let Some((x, y, _, _)) = crop {
            encoder.set_crop_origin(*x, *y);
        }

        Ok(Self {
            encoder: Some(encoder),
            mixer: options.mixer,
            control: control.clone(),
            interval: 10_000_000 / options.fps as i64,
            last: None,
            thumbnail: Some(options.thumbnail),
            frames: 0,
            crop: *crop,
        })
    }

    fn on_frame_arrived(&mut self, frame: &mut Frame, _capture: InternalCaptureControl) -> Result<(), Self::Error> {
        let Some(encoder) = self.encoder.as_mut() else { return Ok(()) };
        let ts = frame.timestamp()?.Duration;

        if self.control.paused.load(Ordering::SeqCst) {
            if let Some(m) = self.mixer.as_mut() {
                m.pause();
            }
            return Ok(());
        }

        let shift = self.control.pending_shift.swap(0, Ordering::SeqCst);
        if shift != 0 {
            encoder.shift_start(shift);
            if let Some(m) = self.mixer.as_mut() {
                m.resume();
            }
        }

        // Windows delivers frames whenever the screen changes, sometimes faster than the chosen
        // frame rate; extra ones are dropped here.
        if let Some(last) = self.last {
            if ts - last < self.interval * 9 / 10 && shift == 0 {
                return Ok(());
            }
        } else {
            self.control.timeline.start();
        }

        if let Some(m) = self.mixer.as_mut() {
            let audio = m.take();
            if !audio.is_empty() {
                encoder.send_audio_buffer(&audio, 0)?;
            }
        }
        encoder.send_frame(frame)?;
        self.last = Some(ts);
        self.frames += 1;

        // A preview picture, taken a few frames in so it is not a half-drawn first frame.
        if self.frames == 8 {
            if let Some(path) = self.thumbnail.take() {
                let _ = save_thumbnail(frame, &path, self.crop);
            }
        }
        Ok(())
    }
}

fn save_thumbnail(frame: &mut Frame, path: &Path, crop: Option<(u32, u32, u32, u32)>) -> anyhow::Result<()> {
    let buffer = match crop {
        Some((x, y, w, h)) => frame.buffer_crop(x, y, x + w, y + h)?,
        None => frame.buffer()?,
    };
    let (w, h) = (buffer.width(), buffer.height());
    let mut scratch = Vec::new();
    // BGRA to RGBA.
    let mut rgba = buffer.as_nopadding_buffer(&mut scratch).to_vec();
    for px in rgba.chunks_exact_mut(4) {
        px.swap(0, 2);
        px[3] = 255;
    }
    let img = image::RgbaImage::from_raw(w, h, rgba).ok_or_else(|| anyhow::anyhow!("bad frame size"))?;
    let scale = 480.0 / w.max(1) as f32;
    let small = image::imageops::resize(&img, 480, ((h as f32 * scale) as u32).max(1), image::imageops::FilterType::Triangle);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    small.save(path)?;
    Ok(())
}

/// A running recording.
pub struct Recording {
    capture: Option<CaptureControl<Handler, anyhow::Error>>,
    pub control: Arc<Control>,
    pub path: PathBuf,
}

impl Recording {
    pub fn start(source: Source, options: Options) -> anyhow::Result<Self> {
        let control = Arc::new(Control::default());
        let path = options.path.clone();
        let cursor = if options.cursor { CursorCaptureSettings::WithCursor } else { CursorCaptureSettings::WithoutCursor };
        let interval = MinimumUpdateIntervalSettings::Custom(Duration::from_micros(1_000_000 / options.fps as u64));

        let crop = match source {
            Source::Region { x, y, width, height, .. } => Some((x, y, width, height)),
            _ => None,
        };
        let flags = Arc::new((Mutex::new(Some(options)), control.clone(), crop));

        let capture = match source {
            Source::Monitor { handle } | Source::Region { handle, .. } => {
                let monitor = Monitor::from_raw_hmonitor(handle as *mut _);
                let settings = Settings::new(
                    monitor,
                    cursor,
                    DrawBorderSettings::WithoutBorder,
                    SecondaryWindowSettings::Default,
                    interval,
                    DirtyRegionSettings::Default,
                    ColorFormat::Bgra8,
                    flags,
                );
                Handler::start_free_threaded(settings)
            }
            Source::Window { hwnd } => {
                let window = Window::from_raw_hwnd(hwnd as *mut _);
                let settings = Settings::new(
                    window,
                    cursor,
                    DrawBorderSettings::WithoutBorder,
                    SecondaryWindowSettings::Include,
                    interval,
                    DirtyRegionSettings::Default,
                    ColorFormat::Bgra8,
                    flags,
                );
                Handler::start_free_threaded(settings)
            }
        }
        .map_err(|e| anyhow::anyhow!("could not start capturing: {e}"))?;

        Ok(Self { capture: Some(capture), control, path })
    }

    pub fn set_mic_muted(&self, muted: bool) {
        if let Some(capture) = &self.capture {
            if let Some(m) = capture.callback().lock().mixer.as_ref() {
                m.set_mic_muted(muted);
            }
        }
    }

    pub fn has_mic(&self) -> bool {
        self.capture
            .as_ref()
            .map(|c| c.callback().lock().mixer.as_ref().is_some_and(Mixer::has_mic))
            .unwrap_or(false)
    }

    /// Stops capturing and writes the file to the end. Returns the recorded length.
    pub fn finish(mut self) -> anyhow::Result<Duration> {
        let capture = self.capture.take().expect("finish is called once");
        let handler = capture.callback();
        capture.stop().map_err(|e| anyhow::anyhow!("capture did not stop cleanly: {e}"))?;

        let mut h = handler.lock();
        let encoder = h.encoder.take();
        let tail = h.mixer.as_mut().map(Mixer::take).unwrap_or_default();
        h.mixer = None;
        let frames = h.frames;
        drop(h);

        if let Some(mut encoder) = encoder {
            if !tail.is_empty() {
                let _ = encoder.send_audio_buffer(&tail, 0);
            }
            encoder.finish().map_err(|e| anyhow::anyhow!("could not finish the file: {e}"))?;
        }
        if frames == 0 {
            anyhow::bail!("no frames were captured");
        }
        Ok(self.control.timeline.elapsed())
    }
}
