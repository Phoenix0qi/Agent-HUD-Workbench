//! A maximum of two clipped, non-activating backdrops per screen. The
//! caller must be the current HUD webview, never a settings or web page.
use super::{owner_for_window, HudWindows};
use serde::Deserialize;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GlassShape {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
    /// Optional per-screen tint in ARGB order. Older webviews omit it.
    #[serde(default)]
    pub tint: Option<[u8; 4]>,
}

impl GlassShape {
    /// Allow a pixel of rounding at the canvas edges under fractional DPI.
    pub(super) fn fits(self, width: i32, height: i32, scale: f64) -> bool {
        self.x * scale >= -1.0
            && self.y * scale >= -1.0
            && self.width >= 1.
            && self.height >= 1.
            && (self.x + self.width) * scale <= f64::from(width) + 1.
            && (self.y + self.height) * scale <= f64::from(height) + 1.
            && self.radius >= 0.
            && self.radius <= self.width.min(self.height) / 2.
    }
}

#[tauri::command]
pub async fn hud_glass(
    window: tauri::WebviewWindow,
    pieces: Vec<GlassShape>,
    dark: bool,
    windows: tauri::State<'_, HudWindows>,
) -> Result<bool, String> {
    owner_for_window(&windows.0, &window)?.ensure_connected()?;
    if pieces.len() > 2 {
        return Err("Only a panel and a dock may use glass".into());
    }
    // IPC accepts only finite, representable coordinates. The native surface
    // also checks the actual client area at its current DPI before drawing.
    if pieces.iter().any(|p| !p.fits(i32::MAX, i32::MAX, 1.0)) {
        return Err("Invalid HUD glass bounds".into());
    }
    super::surface::lay_glass(&window, pieces, dark).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn optional_argb_is_backward_compatible_and_rejects_out_of_range_channels() {
        let mut shape = serde_json::json!({"x":0,"y":5,"width":240,"height":200,"radius":12});
        let parse = |shape: &serde_json::Value| serde_json::from_value::<GlassShape>(shape.clone());
        assert_eq!(parse(&shape).unwrap().tint, None);
        shape["tint"] = serde_json::json!([128, 18, 24, 39]);
        assert_eq!(parse(&shape).unwrap().tint, Some([128, 18, 24, 39]));
        for invalid in [
            serde_json::json!([1, 2, 3]),
            serde_json::json!([300, 0, 0, 1]),
            serde_json::json!([-1, 0, 255, 1]),
        ] {
            shape["tint"] = invalid;
            assert!(parse(&shape).is_err());
        }
    }

    #[test]
    fn glass_stays_on_its_own_canvas_at_fractional_dpi() {
        let piece = GlassShape {
            x: 5.,
            y: 0.,
            width: 795.4,
            height: 320.,
            radius: 24.,
            tint: None,
        };
        assert!(piece.fits(1000, 400, 1.25));
        assert!(!piece.fits(1000, 400, 1.5));
        for invalid in [
            GlassShape {
                radius: -1.,
                ..piece
            },
            GlassShape { x: -2., ..piece },
            GlassShape {
                radius: 161.,
                ..piece
            },
            GlassShape {
                y: f64::NAN,
                ..piece
            },
            GlassShape {
                width: f64::INFINITY,
                ..piece
            },
        ] {
            assert!(!invalid.fits(1000, 400, 1.25));
        }
    }
}
