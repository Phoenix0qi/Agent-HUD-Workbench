//! While Windows ends the session, background work starts no more helper
//! programs. A query is provisional. Only a confirmed end is permanent.
use std::{
    io,
    process::{Child, Command},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SHUTTINGDOWN};

// WM_QUERYENDSESSION can precede the system flag. If a query is abandoned
// without a corresponding WM_ENDSESSION, do not disable helpers for the rest
// of this HUD process. The system flag always takes precedence over this
// grace period, including in command-line processes without a monitor.
const QUERY_GRACE: Duration = Duration::from_secs(5);

enum Phase {
    Running,
    Query(Instant),
    Confirmed,
}

impl Phase {
    fn blocked(&mut self, now: Instant, system_ending: bool) -> bool {
        if system_ending || matches!(self, Self::Confirmed) {
            return true;
        }
        if let Self::Query(since) = self {
            if now.saturating_duration_since(*since) < QUERY_GRACE {
                return true;
            }
            *self = Self::Running;
        }
        false
    }
}

struct SpawnGate {
    phase: Mutex<Phase>,
}

impl SpawnGate {
    const fn new() -> Self {
        Self {
            phase: Mutex::new(Phase::Running),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Phase> {
        self.phase.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn query(&self) {
        let mut phase = self.lock();
        if !matches!(*phase, Phase::Confirmed) {
            *phase = Phase::Query(Instant::now());
        }
    }

    fn set_ending(&self, ending: bool) {
        *self.lock() = if ending {
            Phase::Confirmed
        } else {
            Phase::Running
        };
    }

    fn run<T>(
        &self,
        system_ending: impl FnOnce() -> bool,
        launch: impl FnOnce() -> io::Result<T>,
    ) -> io::Result<T> {
        // Hold the same lock through the check and the one actual spawn.
        // Never enqueue a deferred launch or retry an attempted delivery.
        let mut phase = self.lock();
        if phase.blocked(Instant::now(), system_ending()) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                "Windows is ending the session; the helper program was not started",
            ));
        }
        launch()
    }
}

static GATE: SpawnGate = SpawnGate::new();

/// Pause new helpers until Windows answers its query or a stale query clears.
pub fn query_ending() {
    GATE.query();
}

/// An actual WM_ENDSESSION confirms the shutdown or cancels it immediately.
pub fn set_ending(ending: bool) {
    GATE.set_ending(ending);
}

pub fn is_ending() -> bool {
    GATE.lock().blocked(Instant::now(), system_is_ending())
}

/// A command that is already configured still passes the shutdown check right
/// before its process is created.
pub fn spawn(command: &mut Command) -> io::Result<Child> {
    GATE.run(system_is_ending, || command.spawn())
}

fn system_is_ending() -> bool {
    // SAFETY: GetSystemMetrics takes no pointers; SM_SHUTTINGDOWN only reads
    // the session's state.
    unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) != 0 }
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;
