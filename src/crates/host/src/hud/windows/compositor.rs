//! Rounded, compositor-backed glass on Windows 11 and newer.
use std::cell::RefCell;
use windows::core::{Interface, BOOL};
use windows::System::{DispatcherQueue, DispatcherQueueController};
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_HOSTBACKDROPBRUSH};
use windows::Win32::System::WinRT::Composition::ICompositorDesktopInterop;
use windows::Win32::System::WinRT::{
    CreateDispatcherQueueController, DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
};
use windows::Win32::UI::WindowsAndMessaging::DestroyWindow;
use windows::UI::Color;
use windows::UI::Composition::Desktop::DesktopWindowTarget;
use windows::UI::Composition::{
    CompositionColorBrush, CompositionRoundedRectangleGeometry, Compositor,
};
use windows_numerics::Vector2;

use super::{popup, Backdrop, Surface};
use crate::shell::accent::{tint, Glass};
pub(super) struct Composed {
    tint: CompositionColorBrush,
    outline: CompositionRoundedRectangleGeometry,
    /// Holds the drawing on the window.
    _target: DesktopWindowTarget,
}

impl Composed {
    pub(super) fn paint(
        &self,
        style: Glass,
        width: i32,
        height: i32,
        radius: f32,
    ) -> windows::core::Result<()> {
        self.tint.SetColor(color(tint(style)))?;
        self.outline.SetSize(Vector2 {
            X: width as f32,
            Y: height as f32,
        })?;
        self.outline.SetCornerRadius(Vector2 {
            X: radius,
            Y: radius,
        })
    }
}

thread_local! {
    /// The compositor, made on first use, with the dispatcher queue it needs
    /// when the thread has none of its own; None where it cannot be made.
    static COMPOSITOR: RefCell<Option<Option<(Compositor, Option<DispatcherQueueController>)>>> =
        const { RefCell::new(None) };
}

fn compositor() -> Option<Compositor> {
    COMPOSITOR.with(|made| {
        made.borrow_mut()
            .get_or_insert_with(|| {
                // A compositor needs a dispatcher queue on its thread.
                let queue = if DispatcherQueue::GetForCurrentThread().is_ok() {
                    None
                } else {
                    let options = DispatcherQueueOptions {
                        dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                        threadType: DQTYPE_THREAD_CURRENT,
                        apartmentType: DQTAT_COM_NONE,
                    };
                    match unsafe { CreateDispatcherQueueController(options) } {
                        Ok(queue) => Some(queue),
                        Err(error) => {
                            eprintln!("Agent HUD glass queue: {error}");
                            return None;
                        }
                    }
                };
                match Compositor::new() {
                    Ok(compositor) => Some((compositor, queue)),
                    Err(error) => {
                        eprintln!("Agent HUD glass compositor: {error}");
                        None
                    }
                }
            })
            .as_ref()
            .map(|(compositor, _)| compositor.clone())
    })
}

fn color((a, r, g, b): (u8, u8, u8, u8)) -> Color {
    Color {
        A: a,
        R: r,
        G: g,
        B: b,
    }
}

/// The host backdrop under a tint, clipped to a rounded rectangle, on
/// `window`.
fn draw(compositor: &Compositor, window: HWND, glass: Glass) -> windows::core::Result<Backdrop> {
    let interop: ICompositorDesktopInterop = compositor.cast()?;
    let target = unsafe { interop.CreateDesktopWindowTarget(window, false)? };
    let whole = Vector2 { X: 1., Y: 1. };
    let root = compositor.CreateContainerVisual()?;
    root.SetRelativeSizeAdjustment(whole)?;
    let blur = compositor.CreateSpriteVisual()?;
    blur.SetBrush(&compositor.CreateHostBackdropBrush()?)?;
    blur.SetRelativeSizeAdjustment(whole)?;
    let brush = compositor.CreateColorBrushWithColor(color(tint(glass)))?;
    let tinted = compositor.CreateSpriteVisual()?;
    tinted.SetBrush(&brush)?;
    tinted.SetRelativeSizeAdjustment(whole)?;
    root.Children()?.InsertAtTop(&blur)?;
    root.Children()?.InsertAtTop(&tinted)?;
    let outline = compositor.CreateRoundedRectangleGeometry()?;
    root.SetClip(&compositor.CreateGeometricClipWithGeometry(&outline)?)?;
    target.SetRoot(&root)?;
    Ok(Backdrop {
        window,
        placement: None,
        paint: None,
        surface: Surface::Composed(Composed {
            tint: brush,
            outline,
            _target: target,
        }),
    })
}

pub(super) fn composed(glass: Glass) -> Option<Backdrop> {
    let window = popup()?;
    let on = BOOL::from(true);
    // SAFETY: our own window; the value lives through the call. Without it
    // the host backdrop draws nothing.
    unsafe {
        if DwmSetWindowAttribute(
            window,
            DWMWA_USE_HOSTBACKDROPBRUSH,
            (&on as *const BOOL).cast(),
            std::mem::size_of::<BOOL>() as u32,
        )
        .is_err()
        {
            let _ = DestroyWindow(window);
            return None;
        }
    }
    let Some(compositor) = compositor() else {
        unsafe {
            let _ = DestroyWindow(window);
        }
        return None;
    };
    match draw(&compositor, window, glass) {
        Ok(backdrop) => Some(backdrop),
        Err(error) => {
            eprintln!("Agent HUD glass: {error}");
            unsafe {
                let _ = DestroyWindow(window);
            }
            None
        }
    }
}
