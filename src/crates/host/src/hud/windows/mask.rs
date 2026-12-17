//! Limit the native blur itself to one visible piece. A region is useful
//! for rounding the corners, but cannot constrain the Windows Accent effect.
use windows::core::{Error, Result};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn};

use super::GlassShape;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Outline {
    pub width: i32,
    pub height: i32,
    pub diameter: i32,
}

pub(super) struct Piece {
    pub x: i32,
    pub y: i32,
    pub outline: Outline,
}

impl Piece {
    /// The WebView covers the work area. Its bounds are only for validation,
    /// never the size of a material window, even on the first frame.
    pub(super) fn bounded(
        shape: GlassShape,
        scale: f64,
        origin: POINT,
        canvas: RECT,
    ) -> Option<Self> {
        if !shape.fits(canvas.right, canvas.bottom, scale) {
            return None;
        }
        let width = (shape.width * scale).round().max(1.) as i32;
        let height = (shape.height * scale).round().max(1.) as i32;
        // Reject a whole-canvas request, including one-pixel DPI rounding.
        // The caller hides every backdrop and the page uses its solid fill.
        if width >= canvas.right.saturating_sub(1) && height >= canvas.bottom.saturating_sub(1) {
            return None;
        }
        Some(Self {
            x: origin.x.saturating_add((shape.x * scale).round() as i32),
            y: origin.y.saturating_add((shape.y * scale).round() as i32),
            outline: Outline {
                width,
                height,
                diameter: (2. * shape.radius * scale).round() as i32,
            },
        })
    }
}

impl Outline {
    /// The region is always local to the small popup. Ownership transfers
    /// to Windows only if SetWindowRgn succeeds.
    pub(super) fn apply(self, window: HWND) -> Result<()> {
        let right = self.width.saturating_add(1);
        let bottom = self.height.saturating_add(1);
        unsafe {
            let region = CreateRoundRectRgn(0, 0, right, bottom, self.diameter, self.diameter);
            if region.is_invalid() {
                return Err(Error::from_thread());
            }
            if SetWindowRgn(window, Some(region), true) == 0 {
                let error = Error::from_thread();
                let _ = DeleteObject(region.into());
                return Err(error);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;
    use windows::Win32::Graphics::Gdi::{CreateRectRgn, GetWindowRgn, PtInRegion};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, WS_EX_NOACTIVATE, WS_POPUP,
    };

    const CANVAS: RECT = RECT {
        left: 0,
        top: 0,
        right: 2560,
        bottom: 1390,
    };
    const DOCK: GlassShape = GlassShape {
        x: 974.,
        y: 0.,
        width: 100.,
        height: 20.,
        radius: 10.,
        tint: None,
    };

    #[test]
    fn never_allocate_glass_at_canvas_size() {
        let origin = POINT { x: -2560, y: 40 };
        let piece = Piece::bounded(DOCK, 1.25, origin, CANVAS).unwrap();
        assert_eq!((piece.x, piece.y), (-1342, 40));
        assert_eq!((piece.outline.width, piece.outline.height), (125, 25));
        for delta in [-0.8, 0., 0.8] {
            let full = GlassShape {
                x: 0.,
                width: 2048. + delta,
                height: 1112. + delta,
                ..DOCK
            };
            assert!(Piece::bounded(full, 1.25, origin, CANVAS).is_none());
        }
        let tall = GlassShape {
            x: 0.,
            height: 1112.,
            ..DOCK
        };
        assert!(Piece::bounded(tall, 1.25, origin, CANVAS).is_some());
    }

    #[test]
    fn rounded_corners_use_local_coordinates_even_for_offset_cards() {
        let card = GlassShape {
            x: 754.,
            y: 46.,
            width: 540.,
            height: 880.,
            radius: 26.,
            tint: None,
        };
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_NOACTIVATE,
                w!("STATIC"),
                w!(""),
                WS_POPUP,
                0,
                0,
                675,
                1100,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let region = CreateRectRgn(0, 0, 0, 0);
            for shape in [DOCK, card, DOCK] {
                let outline = Piece::bounded(shape, 1.25, POINT::default(), CANVAS)
                    .unwrap()
                    .outline;
                outline.apply(hwnd).unwrap();
                assert!(GetWindowRgn(hwnd, region).0 > 1);
                let inside = |x, y| PtInRegion(region, x, y).as_bool();
                assert!(!inside(0, 0));
                assert!(inside(0, outline.height / 2));
                assert!(inside(outline.width - 1, outline.height / 2));
                assert!(!inside(outline.width, outline.height / 2));
                assert!(!inside(outline.width / 2, outline.height));
            }
            let _ = DeleteObject(region.into());
            DestroyWindow(hwnd).unwrap();
        }
    }
}
