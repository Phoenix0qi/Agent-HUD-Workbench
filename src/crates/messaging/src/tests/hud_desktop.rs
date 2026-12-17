use super::*;
#[path = "hud_reply_tests.rs"]
mod replies;

#[test]
fn new_composer_works_while_messaging_is_locked_and_never_probes_recipients() {
    let world = World::on();
    let starts = world.messaging.user_chat();
    let journal = Mutex::new(world.messaging);
    let _held = journal.lock().unwrap();
    let requests = Cell::new(0);
    let query = |method: &str, params: Value| {
        assert_eq!(method, "sessions");
        assert_eq!(params["projectCatalogOnly"], true);
        assert_eq!(params["includeSessionProjects"], true);
        requests.set(requests.get() + 1);
        Ok(json!({"projectCatalog":[]}))
    };
    let host = Host {
        snapshot: &world.snapshot,
        query: &query,
        conversations: None,
    };
    let targets = starts.hud_targets(&host);
    assert_eq!(targets["sessions"], json!([]));
    assert!(targets["starts"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["client"] == "codex"));
    assert_eq!(requests.get(), 1);
    // The fixture has an isolated fake process runner. No client is launched.
    let result = starts
        .hud_start("claude", "", "First message", &host, 1_792_600_000_000)
        .unwrap();
    assert_eq!(result["state"], "started", "{result}");
    assert_eq!(requests.get(), 1);
    assert_eq!(world.flights.lock().unwrap().len(), 1);
}

#[test]
fn partial_catalog_retries_read_only_and_refuses_unverified_project_or_disabled_agent() {
    let mut world = World::on();
    let starts = world.messaging.user_chat();
    let root = world.fixture.home().join("work");
    std::fs::create_dir_all(&root).unwrap();
    let busy = Cell::new(true);
    let query = |method: &str, _: Value| {
        assert_eq!(method, "sessions");
        if busy.get() {
            Err("Agent HUD is busy".into())
        } else {
            Ok(json!({"projectCatalog":[{"source":"codex", "root":root}]}))
        }
    };
    let host = Host {
        snapshot: &world.snapshot,
        query: &query,
        conversations: None,
    };
    let partial = starts.hud_targets(&host);
    assert_eq!(partial["catalogPending"], true);
    assert!(!partial["starts"].as_array().unwrap().is_empty());
    busy.set(false);
    let ready = starts.hud_targets(&host);
    assert!(ready.get("catalogPending").is_none());
    assert!(ready["starts"].as_array().unwrap().iter().any(|s| {
        s["client"] == "codex" && s["folders"].as_array().unwrap().contains(&json!(root))
    }));
    busy.set(true);
    let folder = root.to_str().unwrap();
    let reason = starts
        .hud_create_project(&host, folder, "Project")
        .unwrap_err();
    assert!(!reason.is_empty() && !reason.contains("Agent HUD is busy"));
    for text in ["message", "  ", "/goal objective", PHONE_TAG] {
        let result = starts.hud_start("codex", folder, text, &host, 0).unwrap();
        assert_eq!(result["state"], "refused");
    }
    world.snapshot["providers"] = json!([{"id":"codex","enabled":false}]);
    world.snapshot["settings"]["claudeMessages"] = json!(false);
    let disabled = Host {
        snapshot: &world.snapshot,
        query: &query,
        conversations: None,
    };
    busy.set(false);
    let offers = starts.hud_targets(&disabled);
    for client in ["codex", "claude"] {
        assert!(offers["starts"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["client"] != client));
        let result = starts.hud_start(client, "", "test", &disabled, 0).unwrap();
        assert_eq!(result["state"], "refused");
    }
    assert!(world.flights.lock().unwrap().is_empty());
}

#[test]
fn goal_commands_cannot_fall_back_to_plain_messages_or_create_sessions() {
    let world = World::on();
    let query = world.transcripts.query();
    let host = Host {
        snapshot: &world.snapshot,
        query: &query,
        conversations: None,
    };
    for (target, text) in [
        (
            json!({"kind":"session","client":"codex","sessionId":CODEX}),
            "/goal",
        ),
        (
            json!({"kind":"session","client":"codex","sessionId":CODEX}),
            "  /GoAl\n 目标",
        ),
        (
            json!({"kind":"session","client":"claude","sessionId":CLAUDE}),
            "/goal test",
        ),
        (
            json!({"kind":"new","client":"codex","folder":""}),
            "/goal New",
        ),
        (
            json!({"kind":"new","client":"claude","folder":""}),
            "/goal New",
        ),
    ] {
        let target: UserTarget = serde_json::from_value(target).unwrap();
        let response = world
            .messaging
            .hud_user_send(&target, text, &host, 1_792_600_000_000)
            .unwrap();
        assert_eq!(response["state"], "refused");
    }
    assert!(world.codex.0.lock().unwrap().is_empty());
    assert!(world.flights.lock().unwrap().is_empty());
    let target = UserTarget::Session {
        client: "codex".into(),
        session_id: CODEX.into(),
    };
    let plain = "How does /goal work?";
    let response = world
        .messaging
        .hud_user_send(&target, plain, &host, 1_792_600_000_000)
        .unwrap();
    assert_ne!(response["state"], "refused");
    assert_eq!(world.codex.0.lock().unwrap()[0].text, plain);
}

#[test]
fn desktop_project_folders_are_revalidated_and_not_shared_with_other_entry_points() {
    let mut world = World::on();
    let root = world.fixture.home().join("新项目");
    let absent = root.join("absent");
    std::fs::create_dir_all(&root).unwrap();
    let active = Cell::new(true);
    let fallback = world.transcripts.query();
    let query = |method: &str, p: Value| {
        if method == "sessions" && p["projectCatalogOnly"] == true {
            let catalog = if active.get() {
                vec![
                    json!({"source":"codex","root":root}),
                    json!({"source":"codex","root":absent}),
                    json!({"source":"codex","root":"relative"}),
                    json!({"source":"codex","root":root}),
                ]
            } else {
                vec![]
            };
            Ok(json!({"projectCatalog":catalog}))
        } else {
            fallback(method, p)
        }
    };
    let host = Host {
        snapshot: &world.snapshot,
        query: &query,
        conversations: None,
    };
    let count = |value: Value| {
        value["starts"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|a| a["folders"].as_array().unwrap())
            .filter(|f| **f == json!(root))
            .count()
    };
    assert_eq!(count(world.messaging.user_sessions(&host)), 0);
    let desktop = world.messaging.hud_user_sessions(&host, None, None);
    assert_eq!(count(desktop.clone()), 1);
    assert!(!desktop.to_string().contains("absent"));
    assert_eq!(count(world.messaging.user_sessions(&host)), 0);
    active.set(false);
    let target = UserTarget::New {
        client: "codex".into(),
        folder: root.to_string_lossy().into_owned(),
    };
    let stale = world
        .messaging
        .hud_user_send(&target, "start", &host, 1_792_600_000_000)
        .unwrap();
    assert_eq!(stale["state"], "refused");
    assert_eq!(
        count(world.messaging.hud_user_sessions(&host, None, None)),
        0
    );
    assert!(world.flights.lock().unwrap().is_empty());
}
