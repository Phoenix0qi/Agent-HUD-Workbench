//! The Windows HUD host: a WebView2 window positioned in physical desktop
//! pixels, with Win32 button and modifier state. Geometry, hover and drag state
//! stay in the shared owner.
pub(super) use super::generic::{
    global_pointer, panel_builder, place, set_drag_cursor, set_ignore_cursor, shown,
};
use super::PointerKeys;
#[path = "windows/backdrop.rs"]
mod backdrop;
#[path = "windows/displays.rs"]
mod displays;
#[path = "windows/focus_history.rs"]
mod focus_history;
#[path = "windows/order.rs"]
mod order;
pub(super) use order::WindowOrder;
#[path = "windows/page.rs"]
mod page;
#[path = "windows/text_focus.rs"]
mod text_focus;
pub(super) use displays::{measure_screens, screen};
pub(super) use page::watch_page;
pub(super) use text_focus::{begin_text_focus, end_text_focus, holds_text_focus, TextFocusOrigin};

/// Windows reports global physical desktop pixels, with a per-window DPI scale.
pub(super) const GLOBAL_POINTS: bool = false;
pub(super) const COORDINATE_SPACE: &str = "monitor-scaled-physical-top-left";
/// The taskbar is a topmost window too: whichever was clicked last draws on top,
/// so an edge HUD rests beside it, inside the work area, never under it.
pub(super) fn dock_in_work_area() -> bool {
    true
}
/// The window keeps its whole canvas. One hanging from the right or bottom
/// edge grows by moving its top-left corner, and Windows shows the old
/// picture at the new corner until WebView2 has drawn again: the HUD jumped
/// aside as its panel began to open and blinked once it had closed (Open
/// #129). A transparent window hides nothing of the windows under it here.
pub(super) const WINDOW_FOLLOWS_DEPTH: bool = false;

pub(super) fn native_drag() -> bool {
    true
}

pub(super) fn fixed_canvas() -> bool {
    false
}

pub(super) fn live_pointer_origin() -> bool {
    false
}

/// A HUD here is on every desktop as it is, but after the displays change
/// (a screen unplugged, Open #251) Windows can stop showing a topmost window
/// that is still visible, on screen and drawn: only setting it topmost again
/// brings it back. So the HUD takes its place over the topmost windows again,
/// with its glass just under it. A hidden HUD stays hidden.
pub(super) fn rejoin_desktops(window: &tauri::WebviewWindow) {
    let Ok(hud) = hwnd(window) else {
        return;
    };
    let raw = hud.0 as isize;
    let rejoin = move || {
        let hud = windows::Win32::Foundation::HWND(raw as *mut core::ffi::c_void);
        order::raise(hud, true);
    };
    if let Err(error) = window.run_on_main_thread(rejoin) {
        eprintln!("Agent HUD topmost: {error}");
    }
}

pub(super) async fn lay_glass(
    window: &tauri::WebviewWindow,
    pieces: Vec<super::glass::GlassShape>,
    dark: bool,
) -> Result<bool, String> {
    let raw = hwnd(window)?.0 as isize;
    let scale = window.scale_factor().map_err(|err| err.to_string())?;
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window
        .run_on_main_thread(move || {
            let hud = windows::Win32::Foundation::HWND(raw as *mut core::ffi::c_void);
            let _ = tx.try_send(backdrop::lay(hud, &pieces, dark, scale));
        })
        .map_err(|err| err.to_string())?;
    Ok(rx.recv().await.unwrap_or(false))
}

pub(super) fn release_glass(window: &tauri::WebviewWindow) {
    if let Ok(hud) = hwnd(window) {
        let raw = hud.0 as isize;
        let _ = window.run_on_main_thread(move || {
            backdrop::drop_all(windows::Win32::Foundation::HWND(
                raw as *mut core::ffi::c_void,
            ));
        });
    }
}

pub(super) fn edge_hud_unsupported() -> Option<&'static str> {
    None
}

fn hwnd(window: &tauri::WebviewWindow) -> Result<windows::Win32::Foundation::HWND, String> {
    let raw = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    Ok(windows::Win32::Foundation::HWND(
        raw as *mut core::ffi::c_void,
    ))
}

/// A context menu can extend outside its WebView. Keep the conversation
/// open only for a menu belonging to this screen's window.
pub(super) fn menu_open(window: &tauri::WebviewWindow) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetGUIThreadInfo, GA_ROOTOWNER, GUITHREADINFO, GUI_INMENUMODE,
        GUI_POPUPMENUMODE,
    };
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        if GetGUIThreadInfo(0, &mut info).is_err()
            || !(info.flags.contains(GUI_INMENUMODE) || info.flags.contains(GUI_POPUPMENUMODE))
            || info.hwndMenuOwner.is_invalid()
        {
            return false;
        }
        hwnd(window).is_ok_and(|hud| GetAncestor(info.hwndMenuOwner, GA_ROOTOWNER) == hud)
    }
}

fn key_down(virtual_key: i32) -> bool {
    // Query only button/modifier state. The low "pressed since last call" bit is
    // deliberately ignored; no keyboard event stream is installed.
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAsyncKeyState(virtual_key: i32) -> i16;
    }
    unsafe { GetAsyncKeyState(virtual_key) < 0 }
}

pub(super) fn left_mouse_down() -> Result<bool, String> {
    Ok(key_down(mouse_button_keys().0))
}

/// GetAsyncKeyState reports physical buttons; the HUD follows the user's
/// primary button just as the WebView's pointer events do.
fn mouse_button_keys() -> (i32, i32) {
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
    logical_mouse_buttons(unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0)
}

fn logical_mouse_buttons(swapped: bool) -> (i32, i32) {
    if swapped {
        (0x02, 0x01)
    } else {
        (0x01, 0x02)
    }
}

pub(super) fn pointer_keys() -> PointerKeys {
    let (primary, secondary) = mouse_button_keys();
    let buttons = [
        (primary, 1),
        (secondary, 2),
        (0x04, 4),
        (0x05, 8),
        (0x06, 16),
    ]
    .into_iter()
    .fold(0, |bits, (key, mask)| {
        bits | if key_down(key) { mask } else { 0 }
    });
    PointerKeys {
        buttons: Some(buttons),
        alt: Some(key_down(0x12)),
        ctrl: Some(key_down(0x11)),
        meta: Some(key_down(0x5b) || key_down(0x5c)),
        shift: Some(key_down(0x10)),
    }
}

/// Whether the HUD occupies the full width of the work area at every edge.
pub(super) const WORK_AREA_CANVAS: bool = true;
