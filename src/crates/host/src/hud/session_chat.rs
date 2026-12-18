//! Text typed into a conversation on a connected HUD screen.
use super::{owner_for_window, HudWindows};
use crate::{messages::USER_WAIT, service::Service, AppState};
use agent_hud_messaging::UserTarget;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{sync::PoisonError, time::Duration};
use tauri::Manager;

#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "camelCase")]
pub(crate) enum ChatRequest {
    SetCodexReadState {
        id: String,
        read: bool,
        #[serde(default, rename = "expectedRevision")]
        expected_revision: Option<String>,
    },
    VerifyQuestion {
        id: String,
        session: String,
        key: String,
        #[serde(default, rename = "afterOpen")]
        after_open: bool,
    },
    Targets {
        id: Option<String>,
        client: Option<String>,
        #[serde(default, rename = "startsOnly")]
        starts_only: bool,
    },
    Read {
        id: String,
        client: Option<String>,
        cursor: Option<u64>,
        before: Option<u64>,
        #[serde(default, rename = "includeProgress")]
        include_progress: bool,
    },
    CreateProject {
        folder: String,
        label: String,
    },
    Send {
        target: UserTarget,
        text: String,
        #[serde(default, rename = "queueOnly")]
        queue_only: bool,
    },
}

#[tauri::command]
pub(crate) async fn hud_session_chat(
    window: tauri::WebviewWindow,
    windows: tauri::State<'_, HudWindows>,
    request: ChatRequest,
) -> Result<Value, String> {
    let owner = if window.label() == "statistics" {
        None
    } else {
        Some(owner_for_window(&windows.0, &window)?)
    };
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(owner) = owner {
            owner.ensure_connected()?;
        }
        let service = window.state::<Service>();
        match request {
            ChatRequest::SetCodexReadState { id, read, expected_revision } => {
                if window.state::<AppState>().demo || !window.is_visible().map_err(|err| err.to_string())? {
                    return Err("Updating Codex read state requires a live window.".into());
                }
                let result = service.messages()?.set_codex_read_state(&id, read, expected_revision.as_deref());
                service.request_pass();
                result
            }
            ChatRequest::VerifyQuestion { id, session, key, after_open } => {
                if window.state::<AppState>().demo || window.label() == "statistics"
                    || !window.is_visible().map_err(|err|err.to_string())? {
                    return Err("核对原题需要打开实时浮窗。".into());
                }
                let check = service.hooks.lock().unwrap_or_else(PoisonError::into_inner)
                    .prepare_question_check(id, session, key)?;
                check.verify(after_open)
            }
            ChatRequest::Read { id, client, cursor, before, include_progress } => {
                let mut backend = service
                    .backend
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner);
                if before.is_some() && cursor.is_some() {
                    return Err("Choose one transcript paging direction".into());
                }
                let mut detail = backend.runtime.local_query(
                    "session_messages",
                    json!({"id":id, "source":client, "messageTail":cursor.is_none() && before.is_none(), "messageBefore":before,
                        "messageCursor":cursor.unwrap_or(0), "messageLimit":200, "includeProgress":include_progress}),
                )?;
                if let Some(fields) = detail.as_object_mut() {
                    fields.retain(|key, _| {
                        matches!(
                            key.as_str(),
                            "session"
                                | "messages"
                                | "messagesPending"
                                | "messageNotice"
                                | "nextMessageCursor"
                                | "previousMessageCursor"
                                | "messagesComplete"
                                | "messagesTruncatedBefore"
                        )
                    });
                }
                Ok(detail)
            }
            ChatRequest::Targets { id, client, starts_only } => {
                if window.state::<AppState>().demo {
                    return Ok(json!({"sessions": [], "starts": [], "demo":true}));
                }
                let messages = service.messages()?;
                messages.with_chat(Duration::from_millis(500), |chat, host| {
                    if starts_only {
                        return Ok(chat.hud_targets(host));
                    }
                    let selected = client.as_deref().zip(id.as_deref());
                    let mut list=chat.hud_recipients(host, selected)?;
                    // Only the local composer for one revalidated root can
                    // inspect its queue. Never attach text to shared lists.
                    if let Some(("codex",thread))=selected {
                        let entry=&list["sessions"][0];
                        if entry["client"]=="codex" && entry["id"]==thread {
                            if let Some(queue)=chat.hud_queued_inputs(thread){
                                list["sessions"][0]["queuedInputs"]=queue;
                            }
                        }
                    }
                    Ok(list)
                })
            }
            ChatRequest::CreateProject { folder, label } => {
                if window.state::<AppState>().demo
                    || !window.is_visible().map_err(|err| err.to_string())?
                {
                    return Err("Creating a project requires a visible HUD.".into());
                }
                service.messages()?.with_chat(USER_WAIT, |chat, host| {
                    chat.hud_create_project(host, &folder, &label)
                })
            }
            ChatRequest::Send { target, text, queue_only } => {
                if window.state::<AppState>().demo
                    || !window.is_visible().map_err(|err| err.to_string())?
                {
                    return Err("Sending requires a visible live conversation window.".into());
                }
                // An unconfirmed delivery is an explicit receipt. A missing
                // snapshot or rejected lookup is a confirmed non-send.
                let result = service.messages()?.with_chat(USER_WAIT, |chat, host| {
                    let now = chrono::Utc::now().timestamp_millis();
                    chat.hud_send(&target, &text, host, now, queue_only)
                });
                Ok(result.unwrap_or_else(|reason| json!({"state":"refused", "reason":reason})))
            }
        }
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_explicit_read_mark_carries_the_version_from_the_clicked_row() {
        let mut value = json!({"method":"setCodexReadState","id":"thread","expectedRevision":"v1"});
        assert!(serde_json::from_value::<ChatRequest>(value.clone()).is_err());
        value["read"] = json!(false);
        assert!(matches!(serde_json::from_value::<ChatRequest>(value),
            Ok(ChatRequest::SetCodexReadState { id, read:false, expected_revision:Some(rev) }) if id=="thread" && rev=="v1"));
    }

    #[test]
    fn waiting_for_a_deep_link_requires_an_explicit_choice() {
        let mut value =
            json!({"method":"verifyQuestion","id":"ticket","session":"thread","key":"page"});
        for flag in [None, Some(false), Some(true)] {
            if let Some(after) = flag {
                value["afterOpen"] = after.into();
            }
            let ChatRequest::VerifyQuestion { after_open, .. } =
                serde_json::from_value(value.clone()).unwrap()
            else {
                panic!()
            };
            assert_eq!(after_open, flag.unwrap_or_default());
        }
    }

    #[test]
    fn only_an_explicit_queue_choice_forces_next_turn() {
        for (flag, expected) in [(None, false), (Some(false), false), (Some(true), true)] {
            let mut value = json!({
                "method":"send", "text":"addition",
                "target":{"kind":"session","client":"codex","sessionId":"chosen"}
            });
            if let Some(flag) = flag {
                value["queueOnly"] = json!(flag);
            }
            let ChatRequest::Send {
                target,
                text,
                queue_only,
            } = serde_json::from_value(value).unwrap()
            else {
                panic!("not a send request")
            };
            assert_eq!(queue_only, expected);
            assert_eq!(text, "addition");
            assert!(
                matches!(target, UserTarget::Session {client,session_id} if client=="codex" && session_id=="chosen")
            );
        }
    }

    #[test]
    fn only_an_explicit_new_composer_skips_session_discovery() {
        for (flag, expected) in [(None, false), (Some(false), false), (Some(true), true)] {
            let mut request = json!({"method":"targets"});
            if let Some(flag) = flag {
                request["startsOnly"] = json!(flag);
            }
            let ChatRequest::Targets { starts_only, .. } = serde_json::from_value(request).unwrap()
            else {
                panic!("not a target request")
            };
            assert_eq!(starts_only, expected);
        }
    }
}
