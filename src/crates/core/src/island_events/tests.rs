use super::*;

fn provider(status: &str, failure: Option<&str>) -> Value {
    json!({"id":"claude","name":"Claude Code","enabled":true,"accountStatus":{"status":status,"failure":failure,"notice":"Claude Code is signed out","failingSince":null}})
}
fn told(tracker: &mut Tracker, row: Value, now: i64) -> usize {
    tracker.update(&[], &[], &[], &[row], now)["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["kind"] == "sign-in-needed")
        .count()
}

#[test]
fn a_sign_out_is_told_once_a_day_and_again_after_signing_in() {
    let mut tracker = Tracker::new();
    let day = 86_400_000;
    let now = Utc::now().timestamp_millis();
    // The first look only notes how things stand.
    assert_eq!(told(&mut tracker, provider("ready", None), now), 0);
    let out = || provider("error", Some("signedOut"));
    assert_eq!(told(&mut tracker, out(), now + 1), 1);
    assert_eq!(told(&mut tracker, out(), now + 2), 1, "told once");
    // Signed in again, then out again within the day: told again.
    assert_eq!(told(&mut tracker, provider("ready", None), now + 3), 1);
    assert_eq!(told(&mut tracker, out(), now + 4), 2);
    let event = tracker.events.back().unwrap();
    assert_eq!(event["source"], "claude");
    assert_eq!(event["title"], "Claude Code");
    assert_eq!(event["message"], "Claude Code is signed out");
    assert_eq!(event["islandAlert"], true);
    // A failure that is not a sign-out in between does not count as
    // signing in, so the same day stays quiet.
    assert_eq!(
        told(&mut tracker, provider("error", Some("failed")), now + 5),
        2
    );
    assert_eq!(told(&mut tracker, out(), now + 6), 2);
    assert_eq!(told(&mut tracker, out(), now + day + 7), 2, "still out");
}

#[test]
fn a_reading_that_only_missed_an_answer_is_not_a_sign_out() {
    let mut tracker = Tracker::new();
    let now = Utc::now().timestamp_millis();
    assert_eq!(told(&mut tracker, provider("ready", None), now), 0);
    assert_eq!(
        told(&mut tracker, provider("error", Some("transient")), now + 1),
        0
    );
}

#[test]
fn a_subagent_completion_does_not_create_a_new_reply_alert() {
    let mut tracker = Tracker::new();
    let at = tracker.started + 30_000;
    let completed = |id: &str, parent: Option<&str>| {
        json!({
            "id": id,
            "source": "codex",
            "title": id,
            "model": "gpt-5.5",
            "parentId": parent,
            "liveFacts": {
                "outcome": "completed",
                "endedAt": iso(at),
                "turnId": "turn-1"
            }
        })
    };

    let events = tracker.update(
        &[completed("main", None), completed("child", Some("main"))],
        &[],
        &[],
        &[],
        at,
    );
    let completions = events["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["kind"] == "completion")
        .collect::<Vec<_>>();

    assert_eq!(completions.len(), 1);
    assert_eq!(completions[0]["sessionId"], "main");
}

#[test]
fn a_parent_reply_arrives_once_while_a_child_or_the_next_turn_is_running() {
    let mut tracker = Tracker::new();
    let at = tracker.started + 10_000;
    let mut log = LiveLog::default();
    let write = |log: &mut LiveLog, kind, id, time, text| {
        log.codex(&json!({"type":"event_msg","timestamp":iso(time),"payload":{
            "type":kind,"turn_id":id,"last_agent_message":text,
        }}));
    };
    write(&mut log, "task_started", "old", at - 20_000, "");
    write(
        &mut log,
        "task_complete",
        "old",
        at - 15_000,
        "Before launch",
    );
    write(&mut log, "task_started", "first", at, "");
    write(
        &mut log,
        "task_complete",
        "first",
        at + 100,
        "First final reply",
    );
    let row = |log: &LiveLog, child: Option<i64>, clock| {
        json!({
            "source":"codex","id":"parent","title":"Parent",
            "liveFacts":log.facts("parent","codex",clock,child),
            "state":log.session_state(clock, "codex", child)
        })
    };
    let running = row(&log, Some(at + 200), at + 250);
    assert_eq!(running["state"], "running");
    assert!(running["liveFacts"]["endedAt"].is_null());
    tracker.note_replies("codex", "parent", &log);
    let events = tracker.update(&[running], &[], &[], &[], at + 250);
    let items = events["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["turnId"], "first");
    assert_eq!(items[0]["message"], "First final reply");
    assert_eq!(items[0]["at"], iso(at + 100));
    let idle = row(&log, None, at + 300);
    tracker.note_replies("codex", "parent", &log);
    tracker.update(&[idle], &[], &[], &[], at + 300);
    assert_eq!(tracker.revision, 1);

    // Another turn starts before the next collection pass.
    write(&mut log, "task_started", "second", at + 400, "");
    write(
        &mut log,
        "task_complete",
        "second",
        at + 500,
        "Second final reply",
    );
    write(&mut log, "task_started", "third", at + 600, "");
    let next = row(&log, None, at + 700);
    assert!(next["liveFacts"]["outcome"].is_null());
    tracker.note_replies("codex", "parent", &log);
    let events = tracker.update(&[next], &[], &[], &[], at + 700);
    assert_eq!(events["items"].as_array().unwrap().len(), 2);
    assert_eq!(events["items"][1]["turnId"], "second");
    assert_eq!(events["items"][1]["message"], "Second final reply");
}

#[test]
fn a_completion_gains_its_final_words_without_a_second_popup() {
    for same_pass in [true, false] {
        let mut tracker = Tracker::new();
        let at = tracker.started + 100;
        let mut log = LiveLog::default();
        log.codex(&json!({"type":"event_msg","timestamp":iso(at),"payload":{
            "type":"task_complete","turn_id":"one","last_agent_message":"Final words"
        }}));
        let row = json!({"id":"parent","source":"codex","liveFacts":{
            "turnId":"one","endedAt":iso(at),"outcome":"completed","message":" "
        }});
        if !same_pass {
            tracker.update(std::slice::from_ref(&row), &[], &[], &[], at);
            assert!(tracker.events[0]["message"].is_null());
        }
        tracker.note_replies("codex", "parent", &log);
        tracker.update(&[row], &[], &[], &[], at + 1);
        assert_eq!(tracker.revision, 1);
        assert_eq!(tracker.events[0]["message"], "Final words");
    }
}

#[test]
fn a_single_collection_keeps_both_clients_replies_after_the_next_turn_starts() {
    let temp = tempfile::tempdir().unwrap();
    let codex = temp.path().join(".codex/sessions");
    let deepseek = temp.path().join(".deepseek/sessions");
    std::fs::create_dir_all(&codex).unwrap();
    std::fs::create_dir_all(&deepseek).unwrap();
    let mut core = AgentHudCore::new(vec![], temp.path().join("app"));
    core.provider_roots = vec![(codex.clone(), "codex"), (deepseek.clone(), "deepseek")];
    let at = Utc::now().timestamp_millis() - 10_000;
    core.island_events.started = at - 1;
    let id = "12345678-1234-1234-1234-123456789012";
    let write = |path, lines: Vec<Value>| {
        let contents: String = lines.into_iter().map(|line| format!("{line}\n")).collect();
        std::fs::write(path, contents).unwrap();
    };
    write(
        codex.join(format!("rollout-reply-{id}.jsonl")),
        vec![
            json!({"timestamp":iso(at),"type":"session_meta","payload":{"id":id,"source":"vscode","cwd":"/test"}}),
            json!({"timestamp":iso(at+1),"type":"event_msg","payload":{"type":"task_started","turn_id":"one"}}),
            json!({"timestamp":iso(at+2),"type":"event_msg","payload":{"type":"task_complete","turn_id":"one","last_agent_message":"Codex final"}}),
            json!({"timestamp":iso(at+3),"type":"event_msg","payload":{"type":"task_started","turn_id":"two"}}),
        ],
    );
    write(
        deepseek.join("session.jsonl"),
        vec![
            json!({"type":"session","version":4,"id":id,"createdAt":at}),
            json!({"type":"turn/start","seq":1,"time":at+1,"data":{"turn":1}}),
            json!({"type":"assistant/message","seq":2,"time":at+2,"data":{"turn":1,"message":{"role":"assistant","content":[{"type":"text","text":"DeepSeek final"}]}}}),
            json!({"type":"turn/end","seq":3,"time":at+3,"data":{"turn":1,"reason":{"kind":"completed"}}}),
            json!({"type":"turn/start","seq":4,"time":at+4,"data":{"turn":2}}),
        ],
    );
    for _ in 0..2 {
        let snapshot = core.request("snapshot", json!({})).unwrap();
        let replies: Vec<_> = snapshot["islandEvents"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["kind"] == "completion")
            .map(|e| {
                (
                    e["source"].as_str().unwrap(),
                    e["message"].as_str().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            replies,
            [("codex", "Codex final"), ("deepseek", "DeepSeek final")]
        );
    }
}

fn codex(hooks: &[&str]) -> Value {
    json!({"id":"codex","name":"Codex","enabled":true,"accountStatus":{"status":"ready","unreviewedHooks":hooks}})
}
fn reviews(tracker: &mut Tracker, row: Value, now: i64) -> Vec<Value> {
    tracker.update(&[], &[], &[], &[row], now)["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["kind"] == "hooks-review-needed")
        .cloned()
        .collect()
}

#[test]
fn hooks_waiting_for_the_user_are_told_after_launch_then_once_a_day() {
    let mut tracker = Tracker::new();
    let day = 86_400_000;
    let start = tracker.started;
    let waiting = || codex(&["permissionRequest", "stop"]);
    // Right after launch the island would take it as already seen.
    assert!(reviews(&mut tracker, waiting(), start + 1_000).is_empty());
    let told = reviews(&mut tracker, waiting(), start + 30_000);
    assert_eq!(told.len(), 1);
    assert_eq!(told[0]["source"], "codex");
    assert_eq!(told[0]["title"], "Codex");
    assert_eq!(told[0]["islandAlert"], true);
    assert_eq!(told[0]["hooks"], json!(["permissionRequest", "stop"]));
    assert!(told[0]["message"].as_str().unwrap().contains("Codex"));
    // Where to allow them, as Codex itself names it.
    assert!(told[0]["step"].as_str().unwrap().contains("Allow all"));
    assert_eq!(reviews(&mut tracker, waiting(), start + 60_000).len(), 1);
    assert_eq!(
        reviews(&mut tracker, waiting(), start + 30_000 + day).len(),
        2
    );
    // Allowed, then changed again: told at once.
    assert_eq!(
        reviews(&mut tracker, codex(&[]), start + 30_001 + day).len(),
        2
    );
    assert_eq!(
        reviews(&mut tracker, waiting(), start + 30_002 + day).len(),
        3
    );
}

#[test]
fn only_the_permission_hook_keeps_approvals_from_the_hud() {
    let mut tracker = Tracker::new();
    let at = tracker.started + 30_000;
    let approvals = reviews(&mut tracker, codex(&["permissionRequest"]), at);
    let mut tracker = Tracker::new();
    let at = tracker.started + 30_000;
    let progress = reviews(&mut tracker, codex(&["userPromptSubmit"]), at);
    assert_ne!(approvals[0]["message"], progress[0]["message"]);
}
