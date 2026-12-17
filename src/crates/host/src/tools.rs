//! Public local MCP channel, attached to the application's existing owners.
use super::{
    backend::{published, Backend, Published},
    messages::AgentMessages,
    presentation::Presentation,
    service::Fair,
};
use agent_hud_runtime::local_tools::{self, Server};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, PoisonError, Weak,
    },
    time::Duration,
};
use tauri::Manager;

mod caller;
mod channel;
mod questions;
use caller::with_caller;
use channel::ChannelState;
/// Cheap reads use the last complete publication, even during long indexing
/// passes. Only ledger queries and edits need the runtime lock.
#[derive(Clone)]
struct Owners {
    backend: Weak<Fair<Backend>>,
    published: Published,
    messages: Arc<AgentMessages>,
}

pub(super) struct ToolsChannel {
    app: tauri::AppHandle,
    owners: Owners,
    directory: PathBuf,
    state: Mutex<ChannelState>,
    questions: Arc<questions::Gate>,
}
impl ToolsChannel {
    pub(super) fn new(
        app: tauri::AppHandle,
        backend: Weak<Fair<Backend>>,
        published: Published,
        messages: Arc<AgentMessages>,
        directory: PathBuf,
    ) -> Self {
        Self {
            app,
            owners: Owners {
                backend,
                published,
                messages,
            },
            directory,
            state: Mutex::new(ChannelState::Disabled),
            questions: Arc::new(questions::Gate::default()),
        }
    }
    pub(super) fn configure(&self, snapshot: &Value) -> Value {
        let enabled = channel_wanted(&snapshot["settings"]);
        let questions_enabled = questions::available(&self.app.config().identifier, snapshot);
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        if !questions_enabled {
            self.questions.configure(&self.app, false);
        }
        let status = state.configure(enabled, std::time::Instant::now(), || {
            let owners = self.owners.clone();
            let app = self.app.clone();
            let questions = Arc::clone(&self.questions);
            let handler = Arc::new(move |request: Value, active: &AtomicBool| {
                let id = request.get("id").cloned().unwrap_or(Value::Null);
                match handle(&app, &owners, &request, active, &questions) {
                    Ok(result) => json!({"id":id,"result":result}),
                    Err(error) => {
                        json!({"id":id,"error":{"code":"tools_unavailable","message":error}})
                    }
                }
            });
            Server::start(&self.directory, handler)
        });
        if questions_enabled {
            self.questions
                .configure(&self.app, status["listening"] == true);
        }
        status
    }
    pub(super) fn needs_repair(&self) -> bool {
        self.state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .needs_repair(std::time::Instant::now())
    }
    pub(super) fn stop(&self) {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        self.questions.configure(&self.app, false);
        *state = ChannelState::Disabled;
    }
}

fn handle(
    app: &tauri::AppHandle,
    owners: &Owners,
    request: &Value,
    active: &AtomicBool,
    questions: &questions::Gate,
) -> Result<Value, String> {
    if !active.load(Ordering::Acquire) {
        return Err("Local tools are disabled".into());
    }
    let backend = owners
        .backend
        .upgrade()
        .ok_or("The application is stopping")?;
    let method = request["method"]
        .as_str()
        .ok_or("Tool method is required")?;
    let params = request.get("params").cloned().unwrap_or(json!({}));
    if method == "host_tool" && questions::handles(&params["name"]) {
        return questions.call(app, &params);
    }
    let snapshot = published(&owners.published);
    if let Some(answer) = published_read(method, snapshot.as_deref(), questions) {
        return answer;
    }
    if HOST_METHODS.contains(&method) {
        let plugin = app.state::<super::deepseek_plugin::DeepSeekPlugin>();
        let data = agent_hud_runtime::local_tools_directory().ok();
        let params = with_caller(
            (plugin.channel(), data.as_deref()),
            snapshot.as_deref(),
            params,
            std::time::SystemTime::now(),
        );
        return owners.messages.call(&params, active);
    }
    let snapshot = snapshot.ok_or("Application data is loading")?;
    if snapshot["settings"]["hudTools"] != true {
        return Err("Local tools are disabled".into());
    }
    match method {
        "get_hud_screenshot" => return super::picture::capture(app, params),
        "get_hud" => {
            // The display can still be inspected without the optional catalog.
            let catalog = token_catalog(&snapshot["generatedAt"]).map(|range| {
                backend
                    .lock_within(Duration::from_millis(150))
                    .ok_or_else(|| "Token catalog is busy. Retry after indexing.".to_owned())
                    .and_then(|mut owner| owner.runtime.local_query("statistics", range))
                    .unwrap_or_else(|error| json!({"error":error}))
            });
            return app
                .state::<Presentation>()
                .tool(method, params, &snapshot, catalog.as_ref());
        }
        _ => {}
    }
    // A relay may disconnect before its blocking callback returns. Bound the
    // wait so abandoned requests cannot exhaust the pipe's worker pool.
    let mut owner = backend
        .lock_within(Duration::from_secs(6))
        .ok_or("Application data is busy. Retry shortly.")?;
    if !active.load(Ordering::Acquire) {
        return Err("Local tools are disabled".into());
    }
    let snapshot = owner
        .snapshot
        .as_ref()
        .ok_or("Application data is loading")?;
    if snapshot["settings"]["hudTools"] != true {
        return Err("Local tools are disabled".into());
    }
    match method {
        "statistics" | "session_detail" | "sessions" => owner.runtime.local_query(method, params),
        "set_setting" => {
            let key = params["key"]
                .as_str()
                .ok_or("Presentation preference is required")?;
            let value = params.get("value").ok_or("Preference value is required")?;
            let settings = owner.runtime.set_presentation(key, value)?;
            let snapshot = owner.snapshot.as_mut().unwrap();
            Arc::make_mut(snapshot)["settings"] = settings;
            owner
                .latest_snapshot
                .write()
                .unwrap_or_else(PoisonError::into_inner)
                .snapshot = owner.snapshot.clone();
            owner.publish_snapshot(app);
            if let Some(view) = app.state::<Presentation>().manual_app_edit(key) {
                crate::coordinator::presentation_changed(app, &view);
            }
            Ok(owner.snapshot.as_ref().unwrap().as_ref().clone())
        }
        "draft_hud" | "discard_hud_draft" | "finish_hud_edit" => {
            let snapshot = Arc::clone(snapshot);
            // The models and agents the token chart can draw, from the ledger over its
            // longest period, 30 days: what get_hud offers and a proposal may name.
            // Read before the owner lock is released; never invented from the HUD tail.
            let catalog = token_catalog(&snapshot["generatedAt"]).map(|range| {
                owner
                    .runtime
                    .local_query("statistics", range)
                    .unwrap_or_else(|error| json!({"error": error}))
            });
            drop(owner);
            let presentation = app.state::<Presentation>();
            let result = presentation.tool(method, params, &snapshot, catalog.as_ref())?;
            crate::coordinator::presentation_changed(app, &presentation.view());
            Ok(result)
        }
        _ => Err("Unknown local application tool".into()),
    }
}

/// These reads have no dependency on the runtime. Even a relay created
/// during an indexing pass must see both messaging and HUD question tools.
fn published_read(
    method: &str,
    snapshot: Option<&Value>,
    questions: &questions::Gate,
) -> Option<Result<Value, String>> {
    match method {
        "host_tools" => {
            // The transport can accept a request just before the first
            // publication. Do not make clients cache an empty tools list.
            let Some(snapshot) = snapshot else {
                return Some(Err("Application data is loading".into()));
            };
            let mut catalog = AgentMessages::tools(snapshot);
            questions.append_tools(&mut catalog);
            Some(Ok(catalog))
        }
        "snapshot" | "refresh" => Some(match snapshot {
            Some(value) if value["settings"]["hudTools"] == true => Ok(value.clone()),
            Some(_) => Err("Local tools are disabled".into()),
            None => Err("Application data is loading".into()),
        }),
        _ => None,
    }
}

/// Discovery and invocation for tool groups provided by the running host.
const HOST_METHODS: [&str; 2] = ["host_tools", "host_tool"];

/// Whether the channel listens: while agents may arrange the HUD or message
/// each other.
pub(super) fn channel_wanted(settings: &Value) -> bool {
    settings["hudTools"] == true || settings["agentMessages"] == true
}

/// The statistics query for the token chart's catalog: the 30 days up to the
/// snapshot, the chart's longest period. Nil without a readable snapshot time.
fn token_catalog(generated_at: &Value) -> Option<Value> {
    let to = chrono::DateTime::parse_from_rfc3339(generated_at.as_str()?).ok()?;
    let from = to - chrono::Duration::days(30);
    Some(
        json!({"from":from.to_rfc3339(),"to":to.to_rfc3339(),"bucketMinutes":1440,"timeZone":"UTC"}),
    )
}

#[cfg(test)]
mod tests {
    use super::caller::hook_caller;
    use super::*;

    #[test]
    fn a_harness_caller_comes_from_the_plugins_note_and_parent_never_reaches_the_tools() {
        use agent_hud_runtime::deepseek_plugin::DeepSeekChannel;
        let temp = tempfile::tempdir().unwrap();
        let channel = DeepSeekChannel::new(temp.path().to_path_buf());
        let notes = temp.path().join("calls/777");
        std::fs::create_dir_all(&notes).unwrap();
        std::fs::write(
            notes.join("n.json"),
            json!({"tool":"some_tool","arguments":{"text":"hi"},"sessionId":"session-a","at":1})
                .to_string(),
        )
        .unwrap();
        let now = std::time::SystemTime::now();
        let call = |parent: Value, caller: Value| json!({"name":"some_tool","arguments":{"text":"hi"},"caller":caller,"parent":parent});
        assert_eq!(
            with_caller((&channel, None), None, call(json!(777), Value::Null), now),
            json!({"name":"some_tool","arguments":{"text":"hi"},"caller":{"client":"deepseek","sessionId":"session-a","turnId":null}})
        );
        // Another host, or a parent that is not a process id: the caller stays unknown.
        for parent in [json!(778), json!("777")] {
            assert_eq!(
                with_caller((&channel, None), None, call(parent, Value::Null), now),
                json!({"name":"some_tool","arguments":{"text":"hi"},"caller":null})
            );
        }
        // A caller the client named itself is kept.
        let codex = json!({"client":"codex","sessionId":"t","turnId":null});
        assert_eq!(
            with_caller((&channel, None), None, call(json!(777), codex.clone()), now)["caller"],
            codex
        );
        // Other host methods pass as they came.
        assert_eq!(
            with_caller((&channel, None), None, json!({}), now),
            json!({})
        );
    }

    #[test]
    fn the_channel_listens_while_agents_may_arrange_the_hud_or_message() {
        assert!(!channel_wanted(&json!({})));
        assert!(!channel_wanted(
            &json!({"hudTools":false,"agentMessages":false})
        ));
        assert!(channel_wanted(&json!({"hudTools":true})));
        assert!(channel_wanted(&json!({"agentMessages":true})));
    }

    #[test]
    fn only_discovery_and_invocation_use_host_tool_groups() {
        // Every other method that comes through the tools channel is HUD
        // tools', where an unknown one is refused.
        for method in ["host_tools", "host_tool"] {
            assert!(HOST_METHODS.contains(&method));
        }
        for method in ["status", "snapshot", "get_hud", "send_message"] {
            assert!(!HOST_METHODS.contains(&method));
        }
    }

    #[test]
    fn a_hook_clients_call_is_named_by_the_process_its_session_runs_from() {
        let session = |id: &str, source: &str, state: &str, pids: Value| json!({"id":id,"source":source,"state":"idle","parentId":null,"hooks":{"pids":pids,"state":state}});
        let snapshot = json!({"sessions":[
            // Two command-line sessions, one process each.
            session("kimi:session_a:main","kimi","running",json!([801, 800])),
            session("kimi:session_b:main","kimi","idle",json!([811, 810])),
            // A desktop app's chats, all from one process.
            session("trae:x","trae","idle",json!([900, 901])),
            session("trae:y","trae","running",json!([900, 901])),
            session("trae:z","trae","running",json!([900, 901])),
            session("cursor:q","cursor","idle",json!([950])),
            session("cursor:r","cursor","idle",json!([950])),
        ]});
        let named = |parent| hook_caller(&[parent], &snapshot).map(|c| c["sessionId"].clone());
        assert_eq!(named(800), Some(json!("kimi:session_a:main")));
        assert_eq!(named(810), Some(json!("kimi:session_b:main")));
        // Two TRAE chats mid-turn: which one called is unknown.
        assert_eq!(named(900), None);
        // None mid-turn: unknown too.
        assert_eq!(named(950), None);
        assert_eq!(named(1234), None);
        let one_running = json!({"sessions":[
            session("trae:x","trae","idle",json!([900])),
            session("trae:y","trae","running",json!([900])),
        ]});
        assert_eq!(
            hook_caller(&[900], &one_running),
            Some(json!({"client":"trae","sessionId":"trae:y","turnId":null}))
        );
        // TRAE runs its hooks from one helper and its MCP servers from
        // another: they meet at the app's own process, above both.
        let helpers = json!({"sessions":[
            session("trae:y","trae","running",json!([7024, 7023, 5781, 5759])),
            session("kimi:session_c:main","kimi","idle",json!([601, 600])),
        ]});
        assert_eq!(
            hook_caller(&[5777, 5759], &helpers).map(|c| c["sessionId"].clone()),
            Some(json!("trae:y"))
        );
        // The nearest process decides: a session started by the relay's own
        // parent wins over the app above it.
        assert_eq!(
            hook_caller(&[600, 5759], &helpers).map(|c| c["sessionId"].clone()),
            Some(json!("kimi:session_c:main"))
        );
        // Kimi started from a Claude Code shell inherits Claude Code's session
        // id; its own hooks win over it. Codex's own naming stays.
        let channel = agent_hud_runtime::deepseek_plugin::DeepSeekChannel::new(
            tempfile::tempdir().unwrap().keep(),
        );
        let call = |caller: Value| json!({"name":"send_message","arguments":{},"caller":caller,"parent":800});
        let now = std::time::SystemTime::now();
        let claude = json!({"client":"claude","sessionId":"c","turnId":null});
        assert_eq!(
            with_caller((&channel, None), Some(&snapshot), call(claude.clone()), now)["caller"]
                ["sessionId"],
            "kimi:session_a:main"
        );
        let codex = json!({"client":"codex","sessionId":"t","turnId":null});
        assert_eq!(
            with_caller((&channel, None), Some(&snapshot), call(codex.clone()), now)["caller"],
            codex
        );
        let elsewhere = json!({"name":"x","arguments":{},"caller":claude.clone(),"parent":4242});
        assert_eq!(
            with_caller((&channel, None), Some(&snapshot), elsewhere, now)["caller"],
            claude
        );
    }
}
