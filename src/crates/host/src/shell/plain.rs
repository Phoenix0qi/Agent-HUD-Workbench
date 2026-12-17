//! Statistics uses its opaque window on platforms without Acrylic.
pub(crate) const CLEAR_STATISTICS: bool = false;

pub(crate) async fn statistics_glass(
    _: &tauri::WebviewWindow,
    _: bool,
    _: bool,
) -> Result<bool, String> {
    Ok(false)
}

/// The login entry shared by an installed workbench and the official build.
pub(crate) const WORKBENCH_LOGIN: Option<&str> = None;
