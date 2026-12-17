//! The native statistics window is destroyed on close. Remember the last
//! normal content size and outer origin relative to its monitor's work area.
//! HUD canvases and their transient hover sizes never enter this store.
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant},
};
use tauri::{LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const IDLE: Duration = Duration::from_millis(350);
const MIN: (f64, f64) = (720., 560.);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) struct Frame {
    pub width: f64,
    pub height: f64,
    offset: Option<(f64, f64)>,
    maximized: bool,
}

impl Default for Frame {
    fn default() -> Self {
        Self {
            width: 1280.,
            height: 820.,
            offset: None,
            maximized: false,
        }
    }
}

impl Frame {
    fn valid(&self) -> bool {
        [self.width, self.height]
            .into_iter()
            .all(|n| (1.0..=65536.0).contains(&n))
            && self
                .offset
                .is_none_or(|(x, y)| x.is_finite() && y.is_finite())
    }

    // Keep the last normal frame when Windows reports a maximized size.
    fn update(&mut self, normal: Option<Frame>) {
        match normal {
            None => self.maximized = true,
            Some(next) if next.valid() => *self = next,
            _ => {}
        }
    }
}

struct State {
    path: PathBuf,
    saved: Frame,
    changed: Option<Instant>,
    pending: bool,
}

impl State {
    fn persist(&self) -> std::io::Result<()> {
        // This is a UI preference, not an IPC endpoint. Do not change
        // permissions on the shared preferences directory.
        let parent = self.path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
        std::fs::create_dir_all(parent)?;
        let mut temp = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(&mut temp, &self.saved)?;
        temp.persist(&self.path)?;
        Ok(())
    }

    fn write(&mut self) {
        if self.changed.is_some() && self.persist().is_ok() {
            self.changed = None;
        }
    }
}

#[derive(Clone)]
pub(crate) struct Memory(Arc<Mutex<State>>);

impl Memory {
    pub fn load(folder: &Path) -> Self {
        let path = folder.join("statistics-window.json");
        let saved = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Frame>(&bytes).ok())
            .filter(Frame::valid)
            .unwrap_or_default();
        Self(Arc::new(Mutex::new(State {
            path,
            saved,
            changed: None,
            pending: false,
        })))
    }

    pub fn saved(&self) -> Frame {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).saved
    }

    pub fn flush(&self) {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .write();
    }

    pub fn observe(&self, window: &tauri::Window, closing: bool) {
        if let Some(next) = sample(window, self.saved()) {
            self.record(next);
        }
        if closing {
            self.flush();
        }
    }

    fn record(&self, next: Frame) {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if next == state.saved {
            return;
        }
        state.saved = next;
        state.changed = Some(Instant::now());
        if state.pending {
            return;
        }
        state.pending = true;
        let memory = self.clone();
        // At most one pending write. The worker never calls back into the UI.
        tauri::async_runtime::spawn_blocking(move || {
            let mut delay = IDLE;
            loop {
                std::thread::sleep(delay);
                let mut state = memory.0.lock().unwrap_or_else(PoisonError::into_inner);
                if let Some(wait) = state.changed.and_then(|at| IDLE.checked_sub(at.elapsed())) {
                    delay = wait;
                    continue;
                }
                state.write();
                state.pending = false;
                break;
            }
        });
    }
}

fn sample(window: &tauri::Window, mut last: Frame) -> Option<Frame> {
    if !window.is_visible().ok()? || window.is_minimized().ok()? || window.is_fullscreen().ok()? {
        return None;
    }
    if window.is_maximized().ok()? {
        last.update(None);
    } else {
        let monitor = window.current_monitor().ok()??;
        let scale = monitor.scale_factor();
        let origin = monitor.work_area().position;
        let point = window.outer_position().ok()?;
        let size = window.inner_size().ok()?.to_logical::<f64>(scale);
        last.update(Some(Frame {
            width: size.width,
            height: size.height,
            offset: Some((
                (f64::from(point.x) - f64::from(origin.x)) / scale,
                (f64::from(point.y) - f64::from(origin.y)) / scale,
            )),
            maximized: false,
        }));
    }
    Some(last)
}

struct Placement {
    size: PhysicalSize<u32>,
    origin: PhysicalPosition<i32>,
    minimum: LogicalSize<f64>,
}

// All absolute coordinates remain physical. Per-monitor scaling applies
// only to dimensions and local offsets, never to another monitor's origin.
fn fit(
    saved: Frame,
    origin: PhysicalPosition<i32>,
    area: PhysicalSize<u32>,
    scale: f64,
    border: (f64, f64),
) -> Placement {
    let axis = |extent: u32, frame: f64, requested: f64, minimum: f64, offset: Option<f64>| {
        let space = extent.saturating_sub((frame * scale).ceil() as u32).max(1);
        let min = minimum.min(f64::from(space) / scale);
        let size = ((requested.max(min) * scale).round() as u32).clamp(1, space);
        let room = space - size;
        let position = offset
            .map(|v| (v * scale).round() as u32)
            .unwrap_or(room / 2)
            .min(room);
        (size, position as i32, min)
    };
    let (w, x, mw) = axis(
        area.width,
        border.0,
        saved.width,
        MIN.0,
        saved.offset.map(|p| p.0),
    );
    let (h, y, mh) = axis(
        area.height,
        border.1,
        saved.height,
        MIN.1,
        saved.offset.map(|p| p.1),
    );
    Placement {
        size: PhysicalSize::new(w, h),
        origin: PhysicalPosition::new(origin.x + x, origin.y + y),
        minimum: LogicalSize::new(mw, mh),
    }
}

pub(crate) fn restore(window: &WebviewWindow, saved: Frame, creating: bool) -> bool {
    let current = window.current_monitor().ok().flatten();
    let Some(monitor) =
        crate::shell::pointer_monitor(window.app_handle()).or_else(|| current.clone())
    else {
        return false;
    };
    if !creating
        && current
            .as_ref()
            .is_some_and(|m| m.position() == monitor.position())
    {
        return true;
    }
    let maximized = if creating {
        saved.maximized
    } else {
        window.is_maximized().unwrap_or(false)
    };
    if !creating && maximized {
        let _ = window.unmaximize();
    }
    let result = place(window, saved, &monitor);
    if maximized {
        let _ = window.maximize();
    }
    result.is_ok()
}

fn place(window: &WebviewWindow, saved: Frame, monitor: &tauri::Monitor) -> tauri::Result<()> {
    let area = monitor.work_area();
    let inner = window.inner_size()?;
    let outer = window.outer_size()?;
    let source_scale = window.scale_factor()?;
    let border = (
        f64::from(outer.width.saturating_sub(inner.width)) / source_scale,
        f64::from(outer.height.saturating_sub(inner.height)) / source_scale,
    );
    let target = fit(
        saved,
        area.position,
        area.size,
        monitor.scale_factor(),
        border,
    );
    window.set_min_size(Some(target.minimum))?;
    window.set_position(target.origin)?;
    window.set_size(target.size)?;
    Ok(())
}

#[cfg(test)]
mod tests;
