use super::*;
use serde_json::json;
use std::{fs::OpenOptions, io::Write};

const CHAT: &str = "11111111-2222-4333-8444-555555555555";
const TURN: &str = "a";

#[test]
fn read_only_card_has_options_and_dismissal_and_only_reads_eligible_rollouts() {
    let dir = tempfile::tempdir().unwrap();
    let sessions = dir.path().join("sessions");
    fs::create_dir(&sessions).unwrap(); // plain directory
    let path = sessions.join("rollout-fixture.jsonl");
    let question = json!({"questions":[{"title":"选哪一个？","options":["甲","乙"]}]});
    let events = [
        json!({"type":"session_meta","payload":{"id":CHAT,"originator":"Codex Desktop","source":"vscode"}}),
        json!({"timestamp":"2026-11-26T12:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":TURN}}),
        json!({"timestamp":"2026-11-26T12:01:00Z","type":"response_item","payload":{"type":"function_call","name":"request_user_input_async","call_id":"call_A","arguments":question.to_string()}}),
        json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_A","output":json!({"accepted":true}).to_string()}}),
    ];
    let contents: String = events.iter().map(|row| format!("{row}\n")).collect();
    fs::write(&path, &contents).unwrap();
    let mut session = json!({"source":"codex","clientId":"codex-desktop","state":"running","liveFacts":{"turnId":TURN},"id":CHAT,"navigationTarget":{"kind":"codex-thread","id":CHAT},"logPath":path});
    let requests = Requests::default();
    let mut w = Workbench::new(dir.path().into()); // plain directory
    w.controls = Bridge::without_probe();
    let outside = dir.path().join("rollout-outside.jsonl");
    fs::write(&outside, contents).unwrap();
    for (key, value) in [
        ("logPath", json!(outside)),
        ("clientId", json!("codex")),
        ("state", json!("idle")),
        ("liveFacts", json!({"turnId":TURN,"outcome":"completed"})),
    ] {
        let previous = session[key].take();
        session[key] = value;
        w.update(&[session.clone()], None, &requests);
        assert!(requests.views(super::super::now_ms()).is_empty());
        session[key] = previous;
    }
    w.update(&[session.clone()], None, &requests);
    let mut cards = requests.views(super::super::now_ms());
    assert_eq!(cards.len(), 1);
    let card = cards[0].clone();
    assert_eq!(card["answerFix"], "locateCodexQuestion");
    assert_eq!(card["answersQuestion"], false);
    let id = card["id"].as_str().unwrap();
    let key = card["questions"][0]["answerKey"].as_str().unwrap();
    assert_eq!(card["questions"][0]["options"][0]["label"], "甲");
    assert!(requests
        .answer(
            id,
            &json!({"kind":"answer","answers":{key:{"selected":["甲"]}}}),
            super::super::now_ms()
        )
        .is_err());
    let mut native = card.clone();
    native["id"] = json!("desktop-owner-id");
    native["answersQuestion"] = json!(true);
    cards.push(native);
    w.retain_pending(&mut cards);
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0]["id"], "desktop-owner-id");
    requests
        .answer(id, &json!({"kind":"leave"}), super::super::now_ms())
        .unwrap();
    w.update(&[session.clone()], None, &requests);
    assert!(requests.views(super::super::now_ms()).is_empty());
    let mut file = OpenOptions::new().append(true).open(path).unwrap();
    writeln!(
        file,
        "{}",
        json!({"type":"event_msg","payload":{"type":"task_complete","turn_id":TURN}})
    )
    .unwrap();
    w.update(&[session], None, &requests);
    assert!(w.cards.is_empty());
    let mut stale = vec![card];
    w.retain_pending(&mut stale);
    assert!(stale.is_empty());
}
