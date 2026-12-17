//! Native reply tests use isolated transports and synthetic recipients.
use super::super::steer::{plugin_answers, running_harness};
use super::*;
use std::{fs::File, time::SystemTime};

#[test]
fn a_live_harness_reply_has_no_agent_label_and_missing_turn_ack_is_uncertain() {
    for (answer, state) in [
        (json!({"startedAt":2,"steeredInto":"7"}), "taken"),
        (json!({"startedAt":2}), "uncertain"),
    ] {
        let mut world = World::on();
        running_harness(&mut world, "7");
        let plugin = plugin_answers(&world, answer);
        let chat = world.messaging.user_chat();
        let sent = chat
            .hud_send(
                &session("deepseek", HARNESS),
                "typed words",
                &host(&world.snapshot),
                T0,
                false,
            )
            .unwrap();
        let prompt = plugin.join().unwrap();
        assert_eq!(prompt["text"], "typed words");
        assert_eq!(sent["state"], state, "{sent}");
        assert_eq!(sent["steered"] == true, state == "taken");
        assert_eq!(
            world.flights.lock().unwrap().len(),
            usize::from(state == "taken")
        );
    }
}

fn open_codex(world: &World, id: &str) -> File {
    let folder = world.fixture.home().join(".codex/thread-writer-locks");
    std::fs::create_dir_all(&folder).unwrap();
    let file = File::create(folder.join(format!("{id}.lock"))).unwrap();
    file.lock().unwrap();
    file
}

fn session(client: &str, id: &str) -> UserTarget {
    UserTarget::Session {
        client: client.into(),
        session_id: id.into(),
    }
}

fn host(snapshot: &Value) -> Host<'_> {
    Host {
        snapshot,
        query: &|method, _| panic!("unexpected {method} query"),
        conversations: None,
    }
}

#[test]
fn running_reply_and_explicit_queue_bypass_journal_and_preserve_other_clients_targets() {
    let mut world = World::on();
    world.state(CODEX, "running");
    let _open = open_codex(&world, CODEX);
    let chat = world.messaging.user_chat();
    let journal = Mutex::new(world.messaging);
    let _held = journal.lock().unwrap();
    world.clients.update_targets(vec![SessionTarget {
        provider: Provider::Claude,
        session_id: CLAUDE.into(),
        thread_id: None,
        parent_id: None,
    }]);
    let here = host(&world.snapshot);
    let listing = chat.hud_recipients(&here, Some(("codex", CODEX))).unwrap();
    let rows = listing["sessions"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], CODEX);
    assert_eq!(rows[0]["reachable"], true);
    assert_eq!(rows[0]["steerable"], true);
    assert_eq!(rows[0]["queueable"], true);
    let target = session("codex", CODEX);
    let first = chat
        .hud_send(&target, "补充\n原文", &here, T0, false)
        .unwrap();
    assert_eq!(first["state"], "taken", "{first}");
    assert_eq!(first["steered"], true);
    assert_eq!(first["sessionId"], CODEX);
    let next = chat.hud_send(&target, "next", &here, T0 + 1, true).unwrap();
    assert_eq!(next["state"], "queued", "{next}");
    assert!(next.get("steered").is_none());
    let sent = world.codex.0.lock().unwrap();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].operation, Operation::Steer);
    assert_eq!(sent[1].operation, Operation::Enqueue);
    assert_eq!(sent[0].text, "补充\n原文");
    assert_eq!(sent[1].text, "next");
    assert_ne!(sent[0].request_id, sent[1].request_id);
    assert!(sent
        .iter()
        .all(|r| r.session_id == CODEX && r.form == PromptForm::Own));
    assert_eq!(world.flights.lock().unwrap().len(), 2);
    let other = world.clients.targets(SystemTime::now());
    assert_eq!(other.len(), 1);
    assert_eq!(other[0].target.session_id, CLAUDE);
}

#[test]
fn a_turn_ending_during_steering_is_not_resubmitted() {
    let mut world = World::on();
    let _open = open_codex(&world, CODEX);
    world.state(CODEX, "running");
    world.codex.1.store(true, AtomicOrdering::SeqCst);
    let chat = world.messaging.user_chat();
    let target = session("codex", CODEX);
    let result = chat
        .hud_send(&target, "once", &host(&world.snapshot), T0, false)
        .unwrap();
    assert_eq!(result["state"], "refused", "{result}");
    assert!(result["reason"]
        .as_str()
        .unwrap()
        .contains("Nothing was sent"));
    assert!(world.flights.lock().unwrap().is_empty());
    assert_eq!(world.codex.0.lock().unwrap().len(), 1);
}

#[test]
fn waiting_idle_or_unowned_codex_and_running_claude_use_the_existing_queue() {
    let mut world = World::on();
    let chat = world.messaging.user_chat();
    let target = session("codex", CODEX);
    let open = open_codex(&world, CODEX);
    for state in ["idle", "waitingForApproval"] {
        world.state(CODEX, state);
        let result = chat
            .hud_send(&target, "queue", &host(&world.snapshot), T0, false)
            .unwrap();
        assert_eq!(result["state"], "queued", "{result}");
    }
    drop(open);
    world.state(CODEX, "running");
    let here = host(&world.snapshot);
    let list = chat.hud_recipients(&here, None).unwrap();
    assert!(list["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["steerable"] == false && r["id"] != CHILD));
    for target in [target, session("claude", CLAUDE)] {
        let sent = chat
            .hud_send(&target, "new words", &here, T0, false)
            .unwrap();
        assert_eq!(sent["state"], "queued", "{sent}");
    }
    let sent = world.codex.0.lock().unwrap();
    assert_eq!(sent.len(), 3);
    assert!(sent.iter().all(|r| r.operation == Operation::Enqueue));
}

#[test]
fn only_an_open_matching_idle_desktop_gets_direct_delivery_and_queue_stays_explicit() {
    let mut world = World::on();
    world.state(CODEX, "idle");
    let chat = world.messaging.user_chat();
    let target = session("codex", CODEX);
    let open = open_codex(&world, CODEX);
    let mut snapshot = world.snapshot.clone();
    snapshot["sessions"][1]["clientId"] = json!("codex-desktop");
    snapshot["sessions"][1]["navigationTarget"] = json!({"kind":"codex-thread","id":CODEX});
    let send = |snapshot: &Value, queue| {
        chat.hud_send(&target, "输入一次", &host(snapshot), T0, queue)
            .unwrap()
    };
    send(&snapshot, false);
    send(&snapshot, true);
    snapshot["sessions"][1]["state"] = json!("waitingForApproval");
    send(&snapshot, false);
    snapshot["sessions"][1]["state"] = json!("idle");
    snapshot["sessions"][1]["navigationTarget"]["id"] = json!(OTHER);
    send(&snapshot, false);
    snapshot["sessions"][1]["navigationTarget"]["id"] = json!(CODEX);
    drop(open);
    send(&snapshot, false);
    let sent = world.codex.0.lock().unwrap();
    assert_eq!(sent.len(), 5);
    let idle = if delivery::CODEX_NATIVE_IDLE_REPLY {
        Operation::Automatic
    } else {
        Operation::Enqueue
    };
    assert_eq!(sent[0].operation, idle);
    assert!(sent[1..].iter().all(|r| r.operation == Operation::Enqueue));
}

#[test]
fn stale_addresses_archived_children_and_disabled_recipients_never_send() {
    let mut world = World::on();
    world.state(CODEX, "running");
    let _open = open_codex(&world, CODEX);
    let chat = world.messaging.user_chat();
    let reject = |snapshot: &Value, client: &str, id: &str| {
        let here = host(snapshot);
        let result = chat
            .hud_send(&session(client, id), "do not send", &here, T0, false)
            .unwrap();
        assert_eq!(result["state"], "refused", "{result}");
    };
    reject(&world.snapshot, "codex", "");
    reject(&world.snapshot, "claude", CODEX);
    reject(&world.snapshot, "claude", CHILD);
    reject(&world.snapshot, "claude", QUIET);
    reject(&world.snapshot, "gemini", OTHER);
    world.snapshot["sessions"][1]["archived"] = json!(true);
    reject(&world.snapshot, "codex", CODEX);
    world.snapshot["sessions"][1]["archived"] = json!(false);
    world.snapshot["providers"] = json!([{"id":"codex","enabled":false}]);
    world.snapshot["settings"]["claudeMessages"] = json!(false);
    reject(&world.snapshot, "codex", CODEX);
    reject(&world.snapshot, "claude", CLAUDE);
    assert!(world.codex.0.lock().unwrap().is_empty());
    assert!(world.flights.lock().unwrap().is_empty());
}

#[test]
fn older_recipient_needs_an_exact_indexed_head_and_never_a_transcript() {
    let mut world = World::on();
    let _open = open_codex(&world, CODEX);
    let chat = world.messaging.user_chat();
    let mut row = world.snapshot["sessions"].as_array_mut().unwrap().remove(1);
    let check = |answer: Result<Value>| {
        let query = |method: &str, params: Value| {
            assert_eq!(method, "session_detail");
            assert_eq!(params, json!({"source":"codex","id":CODEX,"headOnly":true}));
            answer.clone()
        };
        let here = Host {
            snapshot: &world.snapshot,
            query: &query,
            conversations: None,
        };
        chat.hud_send(&session("codex", CODEX), "follow up", &here, T0, false)
            .unwrap()
    };
    // A timed-out status read keeps the typed address available. A failed
    // verification during submission is a definite non-send.
    let slow = Host {
        snapshot: &world.snapshot,
        query: &|_, _| Err("Agent HUD is busy".into()),
        conversations: None,
    };
    assert_eq!(
        chat.hud_recipients(&slow, Some(("codex", CODEX)))
            .unwrap_err(),
        "Agent HUD is busy"
    );
    let busy = check(Err("Agent HUD is busy".into()));
    assert_eq!(busy["state"], "refused");
    assert!(busy["reason"].as_str().unwrap().contains("Cannot verify"));
    for (field, wrong) in [
        ("source", json!("claude")),
        ("id", json!(OTHER)),
        ("archived", json!(true)),
        ("parentId", json!(CLAUDE)),
    ] {
        let mut mismatched = row.clone();
        mismatched[field] = wrong;
        assert_eq!(check(Ok(json!({"session":mismatched})))["state"], "refused");
    }
    assert!(world.codex.0.lock().unwrap().is_empty());
    row["state"] = json!("running");
    assert_eq!(check(Ok(json!({"session":row})))["steered"], true);
    assert_eq!(world.codex.0.lock().unwrap().len(), 1);
}

#[test]
fn selected_transport_rejects_cross_thread_or_non_user_operations_and_deduplicates() {
    let world = World::on();
    let target = SessionTarget {
        provider: Provider::Codex,
        session_id: CODEX.into(),
        thread_id: Some(CODEX.into()),
        parent_id: None,
    };
    let request = SendRequest {
        provider: Provider::Codex,
        session_id: CODEX.into(),
        request_id: "selected-id".into(),
        text: "same words".into(),
        form: PromptForm::Own,
        operation: Operation::Steer,
        expected_turn_id: None,
        model: None,
    };
    for wrong in [
        SessionTarget {
            provider: Provider::Claude,
            ..target.clone()
        },
        SessionTarget {
            session_id: OTHER.into(),
            ..target.clone()
        },
        SessionTarget {
            thread_id: Some(OTHER.into()),
            ..target.clone()
        },
        SessionTarget {
            parent_id: Some(OTHER.into()),
            ..target.clone()
        },
    ] {
        assert!(world
            .clients
            .send_to_selected(request.clone(), wrong)
            .is_err());
    }
    for wrong in [
        SendRequest {
            form: PromptForm::Labelled,
            ..request.clone()
        },
        SendRequest {
            operation: Operation::Interrupt,
            ..request.clone()
        },
        SendRequest {
            operation: Operation::Start,
            ..request.clone()
        },
    ] {
        assert!(world
            .clients
            .send_to_selected(wrong, target.clone())
            .is_err());
    }
    assert!(world.codex.0.lock().unwrap().is_empty());
    for _ in 0..2 {
        let receipt = world
            .clients
            .send_to_selected(request.clone(), target.clone())
            .unwrap();
        assert_eq!(receipt.state, DeliveryState::Steered);
    }
    assert_eq!(world.codex.0.lock().unwrap().len(), 1);
}

#[test]
fn hud_describes_the_platform_policy_for_an_installed_but_closed_codex() {
    let mut world = World::on();
    std::fs::create_dir_all(world.fixture.root.join("Applications/Codex.app")).unwrap();
    world.state(CODEX, "idle");
    let chat = world.messaging.user_chat();
    let here = host(&world.snapshot);
    let listing = chat.hud_recipients(&here, Some(("codex", CODEX))).unwrap();
    let row = &listing["sessions"][0];
    assert_eq!(row["queueable"], true);
    if delivery::CODEX_HUD_QUEUE_WAKES_DESKTOP {
        assert_eq!(row["reachable"], true);
        assert_eq!(row["reason"], words::codex_wakes(language(&world.snapshot)));
        return;
    }
    assert!(row["reachable"].is_null());
    let waits = words::codex_waits(language(&world.snapshot));
    assert_eq!(row["reason"], waits);
    for queue in [true, false] {
        let sent = chat
            .hud_send(&session("codex", CODEX), "test", &here, T0, queue)
            .unwrap();
        assert_eq!(sent["state"], "queued");
        assert_eq!(sent["reason"], waits);
        assert!(sent["queueReceipt"].is_string());
    }
    let _open = open_codex(&world, CODEX);
    let sent = chat
        .hud_send(&session("codex", CODEX), "test", &here, T0, true)
        .unwrap();
    assert_eq!(sent["state"], "queued");
    assert_ne!(sent["reason"], waits);
}
