//! The Windows pipe serves concurrent requests on blocking workers.
use super::*;

#[test]
fn tools_rebind_after_a_previous_process_releases_the_pipe() {
    use crate::tools::ChannelState;
    use agent_hud_runtime::local_tools::{request, Server};
    use std::{
        sync::Arc,
        time::{Duration, Instant},
    };
    let folder = tempfile::tempdir().unwrap();
    let private = folder.path().join("private");
    let start = || Server::start(&private, Arc::new(|args, _| args));
    let previous = start().unwrap();
    let now = Instant::now();
    let mut state = ChannelState::Disabled;
    let status = state.configure(true, now, start);
    assert_eq!(status["listening"], false);
    assert!(!state.needs_repair(now));
    drop(previous);
    let later = now + Duration::from_secs(6);
    assert!(state.needs_repair(later));
    assert_eq!(state.configure(true, later, start)["listening"], true);
    assert_eq!(request(&private, &json!({"ping":1})).unwrap()["ping"], 1);
    assert!(!state.needs_repair(later));
    assert_eq!(state.configure(false, later, start)["listening"], false);
    assert!(!state.needs_repair(later + Duration::from_secs(60)));
}

#[test]
fn a_busy_runtime_does_not_block_pipe_discovery_or_snapshot_reads() {
    use crate::backend::{published, Published};
    use crate::service::Fair;
    use crate::tools::published_read;
    use agent_hud_runtime::local_tools::{request, Server};
    use std::sync::{mpsc, Arc};
    use std::time::Duration;

    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("private");
    let cache = Published::default();
    let gate = Gate::default();
    *gate.0.lock().unwrap() = true;
    let set = |enabled| {
        cache.write().unwrap().snapshot = Some(Arc::new(json!({
            "settings":{"hudTools":enabled, "agentMessages":enabled},
            "generatedAt":"2026-12-10T09:15:16Z"
        })));
    };
    set(true);
    let runtime = Arc::new(Fair::new(()));
    let busy = runtime.lock_last().unwrap();
    let ledger = Arc::clone(&runtime);
    let publication = Arc::clone(&cache);
    let (waiting, started) = mpsc::channel();
    let _server = Server::start(
        &data,
        Arc::new(move |query, _| {
            let snapshot = published(&publication);
            let method = query["method"].as_str().unwrap();
            if let Some(answer) = published_read(method, snapshot.as_deref(), &gate) {
                return answer.unwrap_or_else(|error| json!({"error":error}));
            }
            waiting.send(()).unwrap();
            json!({"served":ledger.lock_within(Duration::from_secs(5)).is_some()})
        }),
    )
    .unwrap();
    let dir = data.clone();
    let ledger_read =
        std::thread::spawn(move || request(&dir, &json!({"method":"sessions"})).unwrap());
    started.recv_timeout(Duration::from_secs(2)).unwrap();
    for _ in 0..4 {
        let catalog = request(&data, &json!({"method":"host_tools"})).unwrap();
        let tools = catalog["tools"].as_array().unwrap();
        for name in ["list_sessions", "send_message", ASK, ANSWER, RESULT] {
            assert!(tools.iter().any(|t| t["name"] == name), "{name}");
        }
        for method in ["snapshot", "refresh"] {
            let snapshot = request(&data, &json!({"method":method})).unwrap();
            assert_eq!(snapshot["generatedAt"], "2026-12-10T09:15:16Z");
        }
    }
    set(false);
    assert!(request(&data, &json!({"method":"snapshot"})).unwrap()["error"].is_string());
    drop(busy);
    assert_eq!(ledger_read.join().unwrap()["served"], true);
}
