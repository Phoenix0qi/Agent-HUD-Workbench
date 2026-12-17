//! WebView2 may activate its host on the initiating click, before the page
//! can request its editing lease. Remember the previous foreground on this
//! HUD's own window messages, on its owning UI thread.
use super::text_focus::TextFocusOrigin;
use std::time::{Duration, Instant};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    UI::{
        Shell::{DefSubclassProc, GetWindowSubclass, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            GetForegroundWindow, GetGUIThreadInfo, GUITHREADINFO, WA_INACTIVE, WM_ACTIVATE,
            WM_ACTIVATEAPP, WM_MOUSEACTIVATE, WM_NCDESTROY,
        },
    },
};

const ID: usize = 1;

#[derive(Default)]
struct History {
    pending: Option<(Instant, TextFocusOrigin)>,
    active: Option<TextFocusOrigin>,
}

pub(super) fn install(target: HWND) -> windows::core::Result<()> {
    unsafe {
        if GetWindowSubclass(target, Some(watch), ID, None).as_bool() {
            return Ok(());
        }
        let state = Box::into_raw(Box::new(History::default()));
        if !SetWindowSubclass(target, Some(watch), ID, state as usize).as_bool() {
            drop(Box::from_raw(state));
            return Err(windows::core::Error::from_thread());
        }
    }
    Ok(())
}

pub(super) fn take_previous(target: HWND) -> Option<TextFocusOrigin> {
    let mut data = 0;
    unsafe {
        if !GetWindowSubclass(target, Some(watch), ID, Some(&mut data)).as_bool() {
            return None;
        }
        (*(data as *mut History)).active.take()
    }
}

unsafe extern "system" fn watch(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    let state = data as *mut History;
    unsafe {
        match msg {
            WM_MOUSEACTIVATE => {
                (*state).pending = TextFocusOrigin::from_previous(hwnd, GetForegroundWindow())
                    .map(|previous| (Instant::now(), previous));
            }
            WM_ACTIVATEAPP if w.0 != 0 && l.0 != 0 => {
                let mut info = GUITHREADINFO {
                    cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                    ..Default::default()
                };
                if GetGUIThreadInfo(l.0 as u32, &mut info).is_ok() {
                    if let Some(origin) = TextFocusOrigin::from_previous(hwnd, info.hwndActive) {
                        (*state).pending = Some((Instant::now(), origin));
                    }
                }
            }
            WM_ACTIVATE if w.0 & 0xffff != WA_INACTIVE as usize => {
                let click = (*state)
                    .pending
                    .take()
                    .filter(|(when, _)| when.elapsed() < Duration::from_secs(1));
                (*state).active = TextFocusOrigin::from_previous(hwnd, HWND(l.0 as *mut _))
                    .or_else(|| click.map(|(_, origin)| origin));
            }
            WM_ACTIVATE | WM_ACTIVATEAPP => *state = History::default(),
            _ => {}
        }
        if msg == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(hwnd, Some(watch), id);
            drop(Box::from_raw(state));
        }
        DefSubclassProc(hwnd, msg, w, l)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::WindowsAndMessaging::GetDesktopWindow;

    #[test]
    fn only_a_distinct_existing_window_can_be_a_focus_origin() {
        let valid = unsafe { GetDesktopWindow() };
        assert!(TextFocusOrigin::from_previous(HWND::default(), valid).is_some());
        assert!(TextFocusOrigin::from_previous(valid, valid).is_none());
        assert!(TextFocusOrigin::from_previous(valid, HWND::default()).is_none());
    }
}
