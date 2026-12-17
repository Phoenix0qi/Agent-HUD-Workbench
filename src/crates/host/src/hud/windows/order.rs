//! Repair a HUD which Windows has slipped below ordinary application windows.
//! WS_EX_TOPMOST can still be set while the native Z order is wrong. Checking
//! the style alone, or only on monitor changes, misses that case.
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
    System::Threading::GetCurrentThreadId,
    UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, SetWindowPos, GWL_EXSTYLE, GW_HWNDPREV, HWND_TOPMOST,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_SHOWWINDOW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    },
};

// Probe on entering or switching applications, and occasionally when neither
// changes (e.g. returning from Show desktop). Never move a healthy window.
const SAMPLE: Duration = Duration::from_millis(96);
const RECHECK: Duration = Duration::from_millis(650);

#[derive(Default)]
struct Schedule {
    sample: Option<Instant>,
    examined: Option<Instant>,
    foreground: HWND,
    inside: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Probe {
    Interaction,
    Periodic,
}

impl Schedule {
    fn due(
        &mut self,
        now: Instant,
        inside: bool,
        foreground: impl FnOnce() -> HWND,
    ) -> Option<Probe> {
        let entered = inside && !self.inside;
        self.inside = inside;
        if !entered
            && self
                .sample
                .is_some_and(|last| now.duration_since(last) < SAMPLE)
        {
            return None;
        }
        self.sample = Some(now);
        let front = foreground();
        let changed = front != self.foreground;
        self.foreground = front;
        let reason = if entered || changed || self.examined.is_none() {
            Probe::Interaction
        } else if self
            .examined
            .is_some_and(|last| now.duration_since(last) >= RECHECK)
        {
            Probe::Periodic
        } else {
            return None;
        };
        self.examined = Some(now);
        Some(reason)
    }
}

pub(in crate::hud) struct WindowOrder {
    hud: Option<HWND>,
    schedule: Schedule,
    queued: Arc<AtomicBool>,
}

impl WindowOrder {
    pub(in crate::hud) fn new(window: &tauri::WebviewWindow) -> Self {
        Self {
            hud: super::hwnd(window).ok(),
            schedule: Schedule::default(),
            queued: Arc::default(),
        }
    }

    pub(in crate::hud) fn check(
        &mut self,
        window: &tauri::WebviewWindow,
        visible: bool,
        inside: bool,
    ) {
        if !visible {
            self.schedule = Schedule::default();
            return;
        }
        let Some(probe) = self
            .schedule
            .due(Instant::now(), inside, || unsafe { GetForegroundWindow() })
        else {
            return;
        };
        if self.queued.load(Ordering::Acquire) {
            return;
        }
        // Each screen's worker has the lifetime of exactly one HUD window.
        if self.hud.is_none() {
            self.hud = super::hwnd(window).ok();
        }
        let Some(hud) = self.hud else { return };
        if !obstructed(hud, probe) {
            return;
        }
        let raw = hud.0 as isize;
        let queued = Arc::clone(&self.queued);
        queued.store(true, Ordering::Release);
        if let Err(error) = window.run_on_main_thread(move || {
            let hud = HWND(raw as *mut _);
            // A hide, focus switch or successful display repair may have
            // happened while this callback was waiting behind other UI work.
            if obstructed(hud, probe) {
                raise(hud, false);
            }
            queued.store(false, Ordering::Release);
        }) {
            self.queued.store(false, Ordering::Release);
            eprintln!("Agent HUD stacking: {error}");
        }
    }
}

fn cloaked(window: HWND) -> bool {
    let mut value = 0_u32;
    // SAFETY: DWM copies a DWORD into the local buffer, never retaining it.
    unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_CLOAKED,
            (&raw mut value).cast(),
            size_of::<u32>() as u32,
        )
        .is_ok()
            && value != 0
    }
}

fn overlaps(a: RECT, b: RECT) -> bool {
    b.left.max(a.left) < b.right.min(a.right) && b.top.max(a.top) < b.bottom.min(a.bottom)
}

fn relevant(style: u32, active: bool, probe: Probe) -> bool {
    if style & WS_EX_TRANSPARENT.0 != 0 {
        return false;
    }
    // Never continually compete with another pinned app. Rejoin on a user
    // interaction with a foreground app, leaving tooltips and IME panels alone.
    style & WS_EX_TOPMOST.0 == 0
        || (probe == Probe::Interaction
            && active
            && style & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) == 0)
}

fn obstructed(hud: HWND, probe: Probe) -> bool {
    // SAFETY: only read window metadata. Another application may destroy or
    // reorder a window during the walk. Bound it and retry on a later sample.
    unsafe {
        if !IsWindowVisible(hud).as_bool() || IsIconic(hud).as_bool() {
            return false;
        }
        let pinned = GetWindowLongW(hud, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0;
        needs_repair(hud, pinned, probe)
    }
}

fn needs_repair(hud: HWND, pinned: bool, probe: Probe) -> bool {
    (!pinned || covered(hud, probe)) && !cloaked(hud)
}

fn covered(hud: HWND, probe: Probe) -> bool {
    unsafe {
        let front = GetForegroundWindow();
        let mut bounds = RECT::default();
        let mut cursor = hud;
        for _ in 0..128 {
            let Ok(other) = GetWindow(cursor, GW_HWNDPREV) else {
                return false;
            };
            if other == hud || other == cursor {
                return false;
            }
            cursor = other;
            if !IsWindowVisible(other).as_bool()
                || IsIconic(other).as_bool()
                || !relevant(
                    GetWindowLongW(other, GWL_EXSTYLE) as u32,
                    other == front,
                    probe,
                )
            {
                continue;
            }
            if bounds == RECT::default() && GetWindowRect(hud, &mut bounds).is_err() {
                return false;
            }
            let mut rect = RECT::default();
            if GetWindowRect(other, &mut rect).is_ok() && overlaps(bounds, rect) && !cloaked(other)
            {
                return true;
            }
        }
        false
    }
}

/// Both the monitor-change path and the order repair run on the owning UI
/// thread. Only monitor recovery needs to re-present an already visible HUD.
pub(super) fn raise(hud: HWND, redisplay: bool) {
    // SAFETY: validate the owner again before touching the retained handle.
    unsafe {
        if GetWindowThreadProcessId(hud, None) != GetCurrentThreadId()
            || !IsWindowVisible(hud).as_bool()
            || (!redisplay && (IsIconic(hud).as_bool() || cloaked(hud)))
        {
            return;
        }
        let mut flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        if redisplay {
            flags |= SWP_SHOWWINDOW;
        }
        if let Err(error) = SetWindowPos(hud, Some(HWND_TOPMOST), 0, 0, 0, 0, flags) {
            eprintln!("Agent HUD topmost: {error}");
            return;
        }
    }
    super::backdrop::restack(hud);
}

#[cfg(test)]
#[path = "order_tests.rs"]
mod tests;
