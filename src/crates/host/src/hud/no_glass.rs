//! The plain HUD adapter, used on platforms without Windows Acrylic.
use super::glass::GlassShape;

pub(super) async fn lay_glass(
    _window: &tauri::WebviewWindow,
    _pieces: Vec<GlassShape>,
    _dark: bool,
) -> Result<bool, String> {
    Ok(false)
}

pub(super) fn release_glass(_: &tauri::WebviewWindow) {}
pub(super) fn rejoin_desktops(_: &tauri::WebviewWindow) {}

pub(super) fn menu_open(_: &tauri::WebviewWindow) -> bool {
    false
}

/// Other hosts manage stacking with their native surface layer.
pub(super) struct WindowOrder;
impl WindowOrder {
    pub(super) fn new(_: &tauri::WebviewWindow) -> Self {
        Self
    }

    pub(super) fn check(&mut self, _: &tauri::WebviewWindow, _: bool, _: bool) {}
}
