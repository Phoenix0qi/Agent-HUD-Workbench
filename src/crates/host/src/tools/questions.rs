//! Direct questions from a Codex session, answered by this workbench's own HUD.
use crate::{hud_questions::HudQuestions, service::Service};
use serde_json::{json, Value};
use std::sync::{Mutex, PoisonError};
use tauri::Manager;
use uuid::Uuid;

const ASK: &str = "hud_ask_user";
const RESULT: &str = "hud_question_result";
const ANSWER: &str = "hud_answer_question";

pub(super) fn handles(name: &Value) -> bool {
    matches!(name.as_str(), Some(ASK | RESULT | ANSWER))
}

pub(super) fn available(app_id: &str, snapshot: &Value) -> bool {
    let settings = &snapshot["settings"];
    app_id == "app.agenthud.sessionchat"
        && snapshot["mode"] == "live"
        && snapshot["connection"]["status"] == "connected"
        && settings["hudTools"] == true
        && settings["answerInHud"] != false
        && !settings["answerOff"]
            .as_array()
            .is_some_and(|disabled| disabled.iter().any(|client| client == "codex-desktop"))
        && snapshot["clients"].as_array().is_some_and(|clients| {
            clients
                .iter()
                .any(|client| client["id"] == "codex-desktop" && client["enabled"] == true)
        })
}

#[derive(Default)]
pub(super) struct Gate(Mutex<bool>);

impl Gate {
    pub(super) fn configure(&self, app: &tauri::AppHandle, enabled: bool) {
        let mut on = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if *on && !enabled {
            app.state::<HudQuestions>().close();
        }
        *on = enabled;
    }

    pub(super) fn append_tools(&self, catalog: &mut Value) {
        if !*self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            return;
        }
        let list = catalog["tools"].as_array_mut().expect("host tool catalog");
        list.push(json!({
            "name": ASK, "readOnly": false,
            "description": "Create one HUD ticket for a question in this Codex chat. Display the same question and options as ordinary chat text. Keep its requestId. If the user answers here, record it with hud_answer_question; read a HUD-first reply with hud_question_result. Do not open a second ticket with request_user_input or request_user_input_async.",
            "inputSchema": {"type":"object","additionalProperties":false,"required":["question"],
                "properties":{
                    "question":{"type":"string","minLength":1,"maxLength":1000},
                    "options":{"type":"array","maxItems":8,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":200}}
                }}
        }));
        list.push(json!({
            "name": RESULT, "readOnly": true,
            "description": "Read the first confirmed answer from either the HUD or this Codex chat. Wait with waitMs=12000 using the original requestId. If the user explicitly answers in chat while pending, call hud_answer_question for that same ticket. Use the returned answer. Cancelled and expired are final; do not create a duplicate built-in question.",
            "inputSchema": {"type":"object","additionalProperties":false,"required":["requestId"],
                "properties":{
                    "requestId":{"type":"string","minLength":1},
                    "waitMs":{"type":"integer","minimum":0,"maximum":12000,"default":0}
                }}
        }));
        list.push(json!({
            "name": ANSWER, "readOnly": false,
            "description": "Record the user's explicit chat reply to this chat's exact HUD question. Use the requestId returned by hud_ask_user and the answer the user gave. The first answer in either place wins; use the answer returned. Never infer an answer or select one for the user.",
            "inputSchema": {"type":"object","additionalProperties":false,"required":["requestId","answer"],"properties":{
                "requestId":{"type":"string","minLength":1},"answer":{"type":"string","minLength":1,"maxLength":4000}
            }}
        }));
    }

    pub(super) fn call(&self, app: &tauri::AppHandle, params: &Value) -> Result<Value, String> {
        let on = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if !*on {
            return Err("请在工作台打开本地 HUD 工具，并允许在 HUD 回答 Codex 追问。".into());
        }
        let (session, turn) = caller(&params["caller"])?;
        let arguments = &params["arguments"];
        let tickets = app.state::<HudQuestions>();
        if params["name"] == RESULT {
            // Changing a setting must be able to cancel an in-flight poll immediately.
            drop(on);
            return tickets.result(&session, turn.as_deref(), arguments);
        }
        let call_id = uuid(&params["call"]).ok_or("缺少工作台中继的调用标识。")?;
        if params["name"] == ANSWER {
            drop(on);
            return tickets.answer_from_chat(&session, arguments);
        }
        let requests = app
            .state::<Service>()
            .hooks
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .requests();
        // Serialize creation with disable/close, but never hold the Backend lock.
        tickets.ask(&requests, &session, turn.as_deref(), arguments, &call_id)
    }
}

fn uuid(value: &Value) -> Option<String> {
    Uuid::parse_str(value.as_str()?)
        .ok()
        .map(|id| id.to_string())
}

// Only use the relay's caller envelope; never accept a tool argument, display name,
// matching session, or a parent-process guess as the identity of the asking chat.
fn caller(envelope: &Value) -> Result<(String, Option<String>), String> {
    if envelope["client"] != "codex" {
        return Err("此追问工具需要由 Codex 会话调用。".into());
    }
    let session = uuid(&envelope["sessionId"]).ok_or("缺少有效的 Codex 会话标识。")?;
    let turn = match &envelope["turnId"] {
        Value::Null => None,
        named => Some(uuid(named).ok_or("Codex 轮次标识无效。")?),
    };
    Ok((session, turn))
}

#[cfg(test)]
mod tests;
