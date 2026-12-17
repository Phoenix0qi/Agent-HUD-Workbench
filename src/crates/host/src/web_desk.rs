//! Desktop-controlled browser access. Never expose native_request, settings,
//! unrestricted filenames, approvals or the MCP caller protocol to a browser.
use crate::{service::Service, AppState};
use agent_hud_lan::{
    console::{address_qr, interfaces, Desk, Files, Handler},
    identity::Identity,
};
use agent_hud_messaging::UserTarget;
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Arc, Mutex, PoisonError};
use tauri::Manager;
mod assets;
mod preview;
mod queries;
use assets::FILES;
use queries::{project, read_request};
#[derive(Default)]
struct Pair {
    local: Option<Desk>,
    lan: Option<Desk>,
}
#[derive(Default)]
pub(crate) struct Consoles(Mutex<Pair>);

#[tauri::command]
pub(crate) async fn browser_console(
    window: tauri::WebviewWindow,
    action: String,
    address: Option<String>,
    writable: Option<bool>,
) -> Result<Value, String> {
    if window.app_handle().config().identifier != "app.agenthud.sessionchat"
        || window.state::<AppState>().demo
        || !(window.label() == "statistics"
            || (action == "open" && window.label().starts_with("hud-")))
        || !window.is_visible().unwrap_or(false)
    {
        return Err("请从工作台或浮窗打开浏览器控制台".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        configure(&window, &action, address, writable == Some(true))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn configure(
    window: &tauri::WebviewWindow,
    action: &str,
    address: Option<String>,
    writable: bool,
) -> Result<Value, String> {
    let holder = window.state::<Consoles>();
    let mut pair = holder.0.lock().unwrap_or_else(PoisonError::into_inner);
    let service = window.state::<Service>();
    if pair.local.as_ref().is_some_and(|d| !d.running()) {
        pair.local = None;
    }
    if pair.lan.as_ref().is_some_and(|d| !d.running()) {
        pair.lan = None;
    }
    match action {
        "open" => {
            if pair.local.is_none() {
                pair.local = Some(Desk::local(FILES, handler(&service, true))?);
            }
            let d = pair.local.as_ref().unwrap();
            agent_hud_runtime::launch_console(d.port(), &d.ticket())?;
        }
        "remote" => {
            let ip = address
                .filter(|a| interfaces().contains(a))
                .ok_or("没有可用的局域网地址")?;
            let dir = window
                .path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join("console-identity");
            let identity = Identity::load("browser-v1", &dir)?;
            let desk = Desk::remote(
                ip.parse().map_err(|_| "无效地址")?,
                identity,
                writable,
                FILES,
                handler(&service, false),
            )?;
            desk.ticket();
            pair.lan = Some(desk);
        }
        "renew" => {
            pair.lan.as_ref().ok_or("局域网访问已关闭")?.ticket();
        }
        "stop" => pair.lan = None,
        "stopLocal" => pair.local = None,
        "status" => (),
        _ => return Err("未知操作".into()),
    }
    if window.label() != "statistics" {
        return Ok(Value::Null);
    }
    let mut remote = pair.lan.as_ref().map(Desk::status).unwrap_or_default();
    if let Some(d) = &pair.lan {
        use base64::Engine;
        remote["qr"] = base64::engine::general_purpose::STANDARD
            .encode(address_qr(d.url())?)
            .into();
    }
    let local = pair.local.as_ref().map(Desk::status).map(|mut v| {
        v.as_object_mut().unwrap().remove("code");
        v
    });
    Ok(json!({"local":local,"remote":remote,"addresses":interfaces()}))
}

fn handler(service: &Service, local: bool) -> Handler {
    let weak = Arc::downgrade(&service.backend);
    let channel = service.messages().ok();
    let shutdown = service.stopped.clone();
    Arc::new(move |op, args, stopped| {
        let backend = weak.upgrade().ok_or("工作台已退出")?;
        let live = || !shutdown.load(Ordering::Acquire) && !stopped.load(Ordering::Acquire);
        if !live() {
            return Err("控制台已关闭".into());
        }
        if op == "preview" && !local {
            return Err("项目文件仅可在本机控制台查看".into());
        }
        if let Some((method, params)) = read_request(op, &args)? {
            let mut owner = backend
                .lock_within(std::time::Duration::from_secs(3))
                .ok_or("采集正在进行，稍后将自动重试。")?;
            if !live() {
                return Err("控制台已关闭".into());
            }
            let mut result = owner.runtime.local_query(method, params)?;
            drop(owner);
            if !live() {
                return Err("控制台已关闭".into());
            }
            if op == "preview" {
                let data = preview::open(&result, &args)?;
                return live().then_some(data).ok_or("控制台已关闭".into());
            }
            if op == "history" {
                preview::describe(&mut result, &args, local);
            }
            return Ok(project(op, result));
        }
        let messages = channel.as_ref().ok_or("客户端正在加载")?;
        messages.as_user(|m, h| {
            if !live() {
                return Err("控制台已关闭".into());
            }
            match op {
                "traffic" => Ok(m.desk_traffic(h)),
                "targets" => Ok(m.user_sessions(h)),
                "send" | "relay" => {
                    let target: UserTarget = serde_json::from_value(args["target"].clone())
                        .map_err(|_| "请选择目标会话")?;
                    let text = args["text"]
                        .as_str()
                        .filter(|t| !t.trim().is_empty() && t.chars().count() <= 32000)
                        .ok_or("请输入 1 到 32000 字")?;
                    let now = chrono::Utc::now().timestamp_millis();
                    if op == "send" {
                        m.user_send(&target, text, h, now)
                    } else {
                        let from: UserTarget = serde_json::from_value(args["from"].clone())
                            .map_err(|_| "请选择来源会话")?;
                        m.desk_relay(h, &from, &target, text, args["reply"] == true, now)
                    }
                }
                _ => Err("未知请求".into()),
            }
        })?
    })
}
#[cfg(test)]
mod browser_tests;
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_never_returns_tools_or_setup_instructions() {
        let result = project(
            "history",
            json!({"session":{"cwd":"private"},"messages":[{"role":"tool","text":"private"},{"role":"user","isPrompt":false,"text":"private"},{"role":"assistant","text":"answer","toolCall":"private"},{"role":"user","isPrompt":true,"text":"question"}]}),
        );
        assert_eq!(result["messages"].as_array().unwrap().len(), 2);
        assert!(!result.to_string().contains("private"));
    }
    #[test]
    fn queries_only_take_known_fields_and_history_search_is_global() {
        let (method,q)=read_request("sessions",&json!({"search":"分析 Agent HUD 桌面与 Android 方案","scope":"active","limit":999999,"rootsOnly":false})).unwrap().unwrap();
        assert_eq!(method, "sessions");
        assert_eq!(q["scope"], "all");
        assert_eq!(q["rootsOnly"], true);
        assert_eq!(q["limit"], 90);
        assert!(read_request("children", &json!({"parentId":"a"})).is_err());
        assert!(read_request("children", &json!({"source":"codex","parentId":""})).is_err());
        let (m,p)=read_request("children",&json!({"source":"codex","parentId":"a","limit":8000,"offset":16,"project":"untrusted"})).unwrap().unwrap();
        assert_eq!(m, "sessions");
        assert_eq!(p["limit"], 16);
        assert!(p["project"].is_null());
        assert_eq!(p["scope"], "all");
        assert_eq!(p["parentId"], "a");
        let (m, p) = read_request(
            "preview",
            &json!({"source":"codex","id":"x","path":"other.md","filename":"fake.md","before":123}),
        )
        .unwrap()
        .unwrap();
        assert_eq!(m, "session_messages");
        assert_eq!(p["messageBefore"], 123);
        assert!(p["path"].is_null() && p["filename"].is_null());
        assert!(read_request("set_setting", &Value::Null).unwrap().is_none());
    }
}
