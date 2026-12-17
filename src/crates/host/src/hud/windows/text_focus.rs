//! Hand the keyboard from the window in front to the HUD's WebView2 controller
//! for an explicit edit. Merely activating the top-level HWND leaves the
//! browser's text field without a native keyboard target.
use std::{
    sync::mpsc,
    time::{Duration, Instant},
};
use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC;
use windows::Win32::{
    Foundation::HWND,
    System::Threading::{AttachThreadInput, GetCurrentThreadId},
    UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow},
};

#[derive(Clone, Copy)]
pub(in crate::hud) struct TextFocusOrigin {
    hwnd: isize,
    thread: u32,
}

impl TextFocusOrigin {
    pub(super) fn from_previous(target: HWND, previous: HWND) -> Option<Self> {
        if previous.is_invalid() || previous == target {
            return None;
        }
        let thread = unsafe { GetWindowThreadProcessId(previous, None) };
        (thread != 0).then_some(Self {
            hwnd: previous.0 as isize,
            thread,
        })
    }
}

// If the worker times out as the UI finishes, dropping the unclaimed grant
// restores the old foreground. A successful caller takes ownership instead.
struct FocusGrant {
    target: isize,
    origin: Option<TextFocusOrigin>,
}

impl Drop for FocusGrant {
    fn drop(&mut self) {
        if let Some(origin) = &self.origin {
            restore(HWND(self.target as *mut _), origin);
        }
    }
}

/// The top-level window stays in front while a WebView2 child receives keys.
/// Polling Tauri's cached focus flag can observe the transfer between them.
pub(in crate::hud) fn holds_text_focus(window: &tauri::WebviewWindow) -> bool {
    super::hwnd(window).is_ok_and(|target| unsafe { GetForegroundWindow() == target })
}

fn activate(target: HWND, previous: HWND) -> bool {
    unsafe {
        if previous == target || SetForegroundWindow(target).as_bool() {
            return GetForegroundWindow() == target;
        }
        // A WebView click can belong to its browser process. Join the
        // foreground input queue only for this user-requested switch.
        let ours = GetCurrentThreadId();
        let theirs = GetWindowThreadProcessId(previous, None);
        if theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, true).as_bool() {
            let _ = SetForegroundWindow(target);
            let _ = AttachThreadInput(ours, theirs, false);
        }
        GetForegroundWindow() == target
    }
}

fn restore(target: HWND, origin: &TextFocusOrigin) {
    let previous = HWND(origin.hwnd as *mut _);
    unsafe {
        // A switch to another app during editing belongs to the user. A
        // destroyed/reused window handle must not receive focus either.
        if GetForegroundWindow() == target
            && GetWindowThreadProcessId(previous, None) == origin.thread
        {
            let _ = SetForegroundWindow(previous);
        }
    }
}

pub(in crate::hud) fn begin_text_focus(
    window: &tauri::WebviewWindow,
) -> Result<Option<TextFocusOrigin>, String> {
    let target = super::hwnd(window)?.0 as isize;
    let deadline = Instant::now() + Duration::from_secs(5);
    let (sender, receiver) = mpsc::channel();
    window
        .with_webview(move |webview| {
            if Instant::now() >= deadline {
                return;
            }
            let target = HWND(target as *mut _);
            let previous = unsafe { GetForegroundWindow() };
            let origin = TextFocusOrigin::from_previous(target, previous).or_else(|| {
                (previous == target)
                    .then(|| super::focus_history::take_previous(target))
                    .flatten()
            });
            let grant = FocusGrant {
                target: target.0 as isize,
                origin,
            };
            let result = if activate(target, previous) {
                unsafe {
                    webview
                        .controller()
                        .MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)
                }
                .map_err(|error| format!("WebView2 could not focus the HUD editor: {error}"))
            } else {
                Err("Windows did not give the HUD editor keyboard focus".to_owned())
            };
            let _ = sender.send(result.map(|()| grant));
        })
        .map_err(|error| error.to_string())?;
    let mut grant = receiver
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| "The HUD webview did not finish taking keyboard focus".to_owned())??;
    Ok(grant.origin.take())
}

pub(in crate::hud) fn end_text_focus(
    window: &tauri::WebviewWindow,
    previous: Option<TextFocusOrigin>,
) -> Result<(), String> {
    if let Some(origin) = previous {
        restore(super::hwnd(window)?, &origin);
    }
    Ok(())
}
