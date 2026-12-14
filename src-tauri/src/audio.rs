//! System sound and microphone, mixed into one 48 kHz stereo track.
//!
//! Each source runs on its own thread and pushes float samples into a queue. The mixer is pulled
//! by the recorder at video pace: it hands over exactly as many samples as wall-clock time says
//! have passed, filling gaps with silence. That matters because Windows sends no loopback data at
//! all while nothing is playing, and a track that skips silence drifts out of sync.

use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Instant,
};

use parking_lot::Mutex;
use wasapi::{DeviceEnumerator, Direction, SampleType, StreamMode, WaveFormat};

pub const RATE: u32 = 48_000;
pub const CHANNELS: u32 = 2;
/// Bytes per interleaved 16-bit stereo frame, as the encoder wants them.
pub const BLOCK_ALIGN: u32 = CHANNELS * 2;

/// Keep at most this much unread audio per source (one second); older samples are dropped.
const MAX_QUEUE: usize = (RATE * CHANNELS) as usize;

struct Source {
    queue: Arc<Mutex<VecDeque<f32>>>,
    muted: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Source {
    fn spawn(direction: Direction, stop: Arc<AtomicBool>) -> anyhow::Result<Self> {
        let queue = Arc::new(Mutex::new(VecDeque::with_capacity(MAX_QUEUE)));
        let muted = Arc::new(AtomicBool::new(false));
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();

        let q = queue.clone();
        let thread = thread::Builder::new().name(format!("audio-{direction:?}")).spawn(move || {
            if let Err(error) = capture(direction, &q, &stop, &ready_tx) {
                let _ = ready_tx.send(Err(error.to_string()));
            }
        })?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(Self { queue, muted, thread: Some(thread) }),
            Ok(Err(error)) => Err(anyhow::anyhow!(error)),
            Err(_) => Err(anyhow::anyhow!("the audio device closed while starting")),
        }
    }
}

fn capture(
    direction: Direction,
    queue: &Mutex<VecDeque<f32>>,
    stop: &AtomicBool,
    ready: &std::sync::mpsc::Sender<Result<(), String>>,
) -> Result<(), Box<dyn std::error::Error>> {
    let _ = wasapi::initialize_mta();
    // Render + Capture below is how WASAPI spells "loopback": record what a speaker plays.
    let device = DeviceEnumerator::new()?.get_default_device(direction)?;
    let mut client = device.get_iaudioclient()?;
    let format = WaveFormat::new(32, 32, SampleType::Float, RATE as usize, CHANNELS as usize, None);
    let (_, min_period) = client.get_device_period()?;
    let mode = StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: min_period };
    client.initialize_client(&format, Direction::Capture, mode, None)?;
    let event = client.set_get_eventhandle()?;
    let reader = client.get_audiocaptureclient()?;
    client.start_stream()?;
    let _ = ready.send(Ok(()));

    let mut bytes = VecDeque::new();
    while !stop.load(Ordering::Relaxed) {
        // A timeout just means silence; loopback sends nothing while nothing plays.
        let _ = event.wait_for_event(100);
        bytes.clear();
        reader.read_from_device_to_deque(&mut bytes)?;
        if bytes.is_empty() {
            continue;
        }
        let (a, b) = bytes.as_slices();
        let mut q = queue.lock();
        for chunk in [a, b] {
            for sample in chunk.chunks_exact(4) {
                q.push_back(f32::from_le_bytes([sample[0], sample[1], sample[2], sample[3]]));
            }
        }
        let excess = q.len().saturating_sub(MAX_QUEUE);
        q.drain(..excess);
    }
    client.stop_stream()?;
    Ok(())
}

/// The sources of one recording and the clock that paces them.
pub struct Mixer {
    sources: Vec<Source>,
    mic: Option<usize>,
    stop: Arc<AtomicBool>,
    clock: Option<Instant>,
    /// Stereo frames handed out so far.
    emitted: u64,
    /// Time spent paused, which the clock skips.
    paused_for: std::time::Duration,
    paused_at: Option<Instant>,
}

impl Mixer {
    /// Opens the requested devices. A device that fails is left out rather than stopping the
    /// recording; the returned list says which ones failed.
    pub fn open(system: bool, mic: bool) -> (Option<Self>, Vec<String>) {
        if !system && !mic {
            return (None, vec![]);
        }
        let stop = Arc::new(AtomicBool::new(false));
        let mut sources = vec![];
        let mut problems = vec![];
        let mut mic_index = None;

        if system {
            match Source::spawn(Direction::Render, stop.clone()) {
                Ok(s) => sources.push(s),
                Err(e) => problems.push(format!("System sound: {e}")),
            }
        }
        if mic {
            match Source::spawn(Direction::Capture, stop.clone()) {
                Ok(s) => {
                    mic_index = Some(sources.len());
                    sources.push(s);
                }
                Err(e) => problems.push(format!("Microphone: {e}")),
            }
        }

        if sources.is_empty() {
            return (None, problems);
        }
        (
            Some(Self { sources, mic: mic_index, stop, clock: None, emitted: 0, paused_for: Default::default(), paused_at: None }),
            problems,
        )
    }

    pub fn has_mic(&self) -> bool {
        self.mic.is_some()
    }

    pub fn set_mic_muted(&self, muted: bool) {
        if let Some(i) = self.mic {
            self.sources[i].muted.store(muted, Ordering::Relaxed);
        }
    }

    pub fn pause(&mut self) {
        if self.paused_at.is_none() {
            self.paused_at = Some(Instant::now());
        }
    }

    pub fn resume(&mut self) {
        if let Some(at) = self.paused_at.take() {
            self.paused_for += at.elapsed();
        }
        // Whatever was heard while paused is not part of the recording.
        for s in &self.sources {
            s.queue.lock().clear();
        }
    }

    /// Everything due since the last call, as 16-bit interleaved stereo bytes. The first call
    /// starts the clock and discards what was captured before the first video frame.
    pub fn take(&mut self) -> Vec<u8> {
        let Some(clock) = self.clock else {
            self.clock = Some(Instant::now());
            for s in &self.sources {
                s.queue.lock().clear();
            }
            return vec![];
        };
        if self.paused_at.is_some() {
            return vec![];
        }

        let running = clock.elapsed().saturating_sub(self.paused_for);
        let due_frames = (running.as_secs_f64() * RATE as f64) as u64;
        let frames = due_frames.saturating_sub(self.emitted) as usize;
        if frames == 0 {
            return vec![];
        }
        self.emitted += frames as u64;

        let samples = frames * CHANNELS as usize;
        let mut mix = vec![0f32; samples];
        for s in &self.sources {
            let mut q = s.queue.lock();
            let n = samples.min(q.len());
            let muted = s.muted.load(Ordering::Relaxed);
            for (out, v) in mix.iter_mut().zip(q.drain(..n)) {
                if !muted {
                    *out += v;
                }
            }
        }

        let mut bytes = Vec::with_capacity(samples * 2);
        for v in mix {
            // Soft clip, so two loud sources together distort gently instead of cracking.
            let v = if v.abs() > 0.9 { v.signum() * (0.9 + (v.abs() - 0.9).tanh() * 0.1) } else { v };
            bytes.extend_from_slice(&((v.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).to_le_bytes());
        }
        bytes
    }
}

impl Drop for Mixer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for s in &mut self.sources {
            if let Some(t) = s.thread.take() {
                let _ = t.join();
            }
        }
    }
}
