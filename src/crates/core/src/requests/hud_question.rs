//! The local HUD asks one question. Validate before removing its live ticket.
use serde_json::Value;

pub const TOOL: &str = "hud_ask_user";
pub const HOLD_MS: u64 = 600_000;

impl super::Requests {
    /// A live preference change also applies to tickets already being displayed.
    pub fn hud_question_deadline(&self, created_ms: i64) -> i64 {
        let state = self
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        created_ms.saturating_add(state.hold_ms.min(HOLD_MS) as i64)
    }
}

pub(super) fn owned(view: &Value) -> bool {
    view["source"] == "codex"
        && view["toolName"] == TOOL
        && view["id"]
            .as_str()
            .is_some_and(|id| id.starts_with("hud-mcp-question:"))
}

pub(super) fn hold_ms(view: &Value, configured: u64) -> i64 {
    if owned(view) {
        configured.min(HOLD_MS) as i64
    } else {
        configured as i64
    }
}

/// Preserve native Unicode text as the user confirmed it in the HUD.
pub fn text<'a>(view: &Value, decision: &'a Value) -> Result<&'a str, String> {
    const INVALID: &str = "请选择一个选项，或填写一个答案。";
    if decision["kind"] != "answer" || decision.as_object().is_none_or(|v| v.len() != 2) {
        return Err(INVALID.into());
    }
    let q = &view["questions"][0];
    let key = q["answerKey"].as_str().ok_or(INVALID)?;
    let answers = decision["answers"]
        .as_object()
        .filter(|v| v.len() == 1)
        .ok_or(INVALID)?;
    let item = answers.get(key).and_then(Value::as_object).ok_or(INVALID)?;
    let selected = item
        .get("selected")
        .and_then(Value::as_array)
        .ok_or(INVALID)?;
    match (selected.as_slice(), item.get("custom")) {
        ([label], None) if item.len() == 1 => label.as_str().filter(|_| {
            q["options"]
                .as_array()
                .is_some_and(|options| options.iter().any(|o| o["label"] == *label))
        }),
        ([], Some(value)) if item.len() == 2 => value.as_str().filter(|s| {
            !s.trim().is_empty()
                && s.chars().count() <= 4000
                && !s
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
        }),
        _ => None,
    }
    .ok_or_else(|| INVALID.into())
}
