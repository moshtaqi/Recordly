//! The recording's own clock: time since the first frame, not counting pauses.

use std::time::{Duration, Instant};

use parking_lot::Mutex;

#[derive(Default)]
struct State {
    started: Option<Instant>,
    paused_at: Option<Instant>,
    paused_for: Duration,
}

#[derive(Default)]
pub struct Timeline {
    state: Mutex<State>,
}

impl Timeline {
    pub fn start(&self) {
        let mut s = self.state.lock();
        if s.started.is_none() {
            s.started = Some(Instant::now());
        }
    }

    pub fn pause(&self) {
        let mut s = self.state.lock();
        if s.paused_at.is_none() {
            s.paused_at = Some(Instant::now());
        }
    }

    pub fn resume(&self) {
        let mut s = self.state.lock();
        if let Some(at) = s.paused_at.take() {
            s.paused_for += at.elapsed();
        }
    }

    /// How long the current pause has lasted, if paused.
    pub fn current_pause(&self) -> Option<Duration> {
        self.state.lock().paused_at.map(|at| at.elapsed())
    }

    pub fn is_paused(&self) -> bool {
        self.state.lock().paused_at.is_some()
    }

    /// Recording time in milliseconds, or None before the first frame or while paused.
    pub fn now_ms(&self) -> Option<f64> {
        let s = self.state.lock();
        if s.paused_at.is_some() {
            return None;
        }
        s.started.map(|t| (t.elapsed() - s.paused_for).as_secs_f64() * 1000.0)
    }

    /// Recording time so far, paused time excluded.
    pub fn elapsed(&self) -> Duration {
        let s = self.state.lock();
        let Some(t) = s.started else { return Duration::ZERO };
        let end = s.paused_at.unwrap_or_else(Instant::now);
        end.duration_since(t).saturating_sub(s.paused_for)
    }
}
