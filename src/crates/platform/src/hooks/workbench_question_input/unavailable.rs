use serde_json::Value;

pub(super) fn check(_: &Value, _: bool) -> Result<bool, String> {
    Err("Codex question controls are unavailable".into())
}

pub(super) fn available(_: &Value) -> bool {
    false
}

pub(super) fn answer(
    _: &Value,
    _: &Value,
    _: &dyn Fn() -> bool,
    _: &mut dyn FnMut(),
) -> Result<(), String> {
    Err("Codex question controls are unavailable".into())
}
