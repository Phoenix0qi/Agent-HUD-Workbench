//! One physically bounded window per glass piece, on both Windows backends.
//! Win10 can blur an entire Accent HWND despite a successful SetWindowRgn.
//! Only the transparent input canvas may span the desktop.
use std::cell::RefCell;
use std::collections::HashMap;

use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect, IsWindowVisible, RegisterClassW,
    SetWindowPos, ShowWindow, SWP_NOACTIVATE, SWP_NOCOPYBITS, SWP_NOMOVE, SWP_NOSIZE,
    SWP_SHOWWINDOW, SW_HIDE, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

use super::super::glass::GlassShape;
use crate::shell::accent::Glass;

#[path = "mask.rs"]
mod mask;
use mask::{Outline, Piece};
#[path = "compositor.rs"]
mod compositor;
use compositor::{composed, Composed};

type Bounds = (i32, i32, i32, i32); // screen x, y, width, height
struct Backdrop {
    window: HWND,
    surface: Surface,
    placement: Option<Bounds>,
    paint: Option<(Outline, Glass)>,
}

enum Surface {
    Composed(Composed),
    Acrylic { glass: Glass },
}

thread_local! {
    /// The backdrops laid, by HUD window and piece. Only the main thread,
    /// which owns them, touches it.
    static LAID: RefCell<HashMap<(isize, usize), Backdrop>> = RefCell::new(HashMap::new());

}

unsafe extern "system" fn procedure(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // WM_NCHITTEST: always "transparent", so the pointer reaches the HUD or
    // whatever lies under the backdrop.
    if message == 0x0084 {
        return LRESULT(-1);
    }
    DefWindowProcW(hwnd, message, wparam, lparam)
}

fn class() -> Option<windows::core::PCWSTR> {
    static REGISTERED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let name = w!("AgentHUDBackdrop");
    let ok = *REGISTERED.get_or_init(|| unsafe {
        let Ok(instance) = GetModuleHandleW(None) else {
            return false;
        };
        let class = WNDCLASSW {
            lpfnWndProc: Some(procedure),
            hInstance: instance.into(),
            lpszClassName: name,
            ..Default::default()
        };
        RegisterClassW(&class) != 0
    });
    ok.then_some(name)
}

fn popup() -> Option<HWND> {
    let class = class()?;
    // Neither backend paints a client bitmap. Redirecting the Accent popup
    // can leave an opaque GDI surface in front of the tint and allocate a
    // new redirection bitmap with every resize on Windows 10.
    let styles = WS_EX_NOACTIVATE
        | WS_EX_TOOLWINDOW
        | WS_EX_TOPMOST
        | WS_EX_TRANSPARENT
        | WS_EX_NOREDIRECTIONBITMAP;
    // SAFETY: our own class, deliberately not owned by the HUD as owned
    // windows must sit above their owner.
    unsafe {
        let window = CreateWindowExW(
            styles,
            class,
            w!(""),
            WS_POPUP,
            0,
            0,
            1,
            1,
            None,
            None,
            GetModuleHandleW(None).ok().map(Into::into),
            None,
        )
        .ok()?;
        // The HUD animates its own content. An independent DWM animation
        // would make the material appear or disappear after the panel.
        let on = windows::core::BOOL::from(true);
        let _ = DwmSetWindowAttribute(
            window,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            (&on as *const windows::core::BOOL).cast(),
            std::mem::size_of_val(&on) as u32,
        );
        Some(window)
    }
}

fn make(glass: Glass) -> Option<Backdrop> {
    if let Some(piece) = composed(glass) {
        return Some(piece);
    }
    let window = popup()?;
    if !crate::shell::accent::acrylic(window, Some(glass)) {
        unsafe {
            let _ = DestroyWindow(window);
        }
        return None;
    }
    Some(Backdrop {
        window,
        placement: None,
        paint: None,
        surface: Surface::Acrylic { glass },
    })
}

impl Backdrop {
    fn draw(&mut self, hud: HWND, piece: Piece, style: Glass) -> windows::core::Result<()> {
        let Piece { x, y, outline } = piece;
        let Outline {
            width,
            height,
            diameter,
        } = outline;
        match &mut self.surface {
            Surface::Composed(surface) => {
                if self.paint != Some((outline, style)) {
                    surface.paint(style, width, height, diameter as f32 / 2.)?;
                }
            }
            Surface::Acrylic { glass } => {
                if style != *glass {
                    if !crate::shell::accent::acrylic(self.window, Some(style)) {
                        return Err(windows::core::Error::from_thread());
                    }
                    *glass = style;
                }
                // A rectangular inset is already clipped by its HWND. Do
                // not allocate/replace a GDI mask for every size change.
                let previous = self.paint.map(|p| p.0);
                if previous != Some(outline)
                    && (diameter > 0 || previous.is_some_and(|p| p.diameter > 0))
                {
                    outline.apply(self.window)?;
                }
            }
        }
        self.paint = Some((outline, style));
        let bounds = (x, y, width, height);
        if self.placement != Some(bounds) || !unsafe { IsWindowVisible(self.window) }.as_bool() {
            // Place and show in one operation. Never stretch the old pixels.
            unsafe {
                SetWindowPos(
                    self.window,
                    Some(hud),
                    x,
                    y,
                    width,
                    height,
                    SWP_NOACTIVATE | SWP_NOCOPYBITS | SWP_SHOWWINDOW,
                )?;
            }
            self.placement = Some(bounds);
        }
        Ok(())
    }
}

/// Applies both surfaces together on the owner thread. A failed draw hides
/// the entire set so the page can keep its original solid fallback.
pub(super) fn lay(hud: HWND, shapes: &[GlassShape], dark: bool, scale: f64) -> bool {
    let mut origin = POINT::default();
    let mut bounds = windows::Win32::Foundation::RECT::default();
    let visible = unsafe {
        IsWindowVisible(hud).as_bool()
            && ClientToScreen(hud, &mut origin).as_bool()
            && GetClientRect(hud, &mut bounds).is_ok()
    };
    let valid = visible
        && !shapes.is_empty()
        && shapes.len() <= 2
        && scale.is_finite()
        && scale > 0.0
        && crate::shell::accent::enabled();
    LAID.with(|laid| {
        let mut laid = laid.borrow_mut();
        let mut success = valid;
        let mut used = 0;
        if valid {
            // Keep host slot ordering stable for two-piece clients.
            for (key, &shape) in shapes.iter().rev().enumerate() {
                let Some(rect) = Piece::bounded(shape, scale, origin, bounds) else {
                    success = false;
                    break;
                };
                let glass = Glass {
                    dark,
                    regular: true,
                    argb: shape.tint,
                };
                let slot = laid.entry((hud.0 as isize, key));
                let piece = match slot {
                    std::collections::hash_map::Entry::Vacant(slot) => {
                        let Some(new) = make(glass) else {
                            success = false;
                            break;
                        };
                        slot.insert(new)
                    }
                    std::collections::hash_map::Entry::Occupied(slot) => slot.into_mut(),
                };
                if let Err(error) = piece.draw(hud, rect, glass) {
                    eprintln!("Agent HUD glass: {error}");
                    success = false;
                    break;
                }
                used += 1;
            }
        }
        for (&(owner, key), piece) in laid.iter() {
            if owner == hud.0 as isize
                && (!success || key >= used)
                && unsafe { IsWindowVisible(piece.window) }.as_bool()
            {
                unsafe {
                    let _ = ShowWindow(piece.window, SW_HIDE);
                }
            }
        }
        success
    })
}

/// Puts every backdrop of `hud` just under it again, after the HUD was set
/// topmost anew. A hidden one stays hidden. Only on the main thread.
pub(super) fn restack(hud: HWND) {
    LAID.with(|laid| {
        for ((owner, _), backdrop) in laid.borrow().iter() {
            if *owner != hud.0 as isize {
                continue;
            }
            // SAFETY: our own window, kept just under the HUD.
            unsafe {
                let _ = SetWindowPos(
                    backdrop.window,
                    Some(hud),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                );
            }
        }
    });
}

/// Every backdrop of a HUD window, when it goes.
pub(super) fn drop_all(hud: HWND) {
    LAID.with(|laid| {
        laid.borrow_mut().retain(|(owner, _), backdrop| {
            if *owner != hud.0 as isize {
                return true;
            }
            unsafe {
                let _ = DestroyWindow(backdrop.window);
            }
            false
        })
    });
}
