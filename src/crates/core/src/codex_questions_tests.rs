use super::*;
use std::io::Write;

fn event(kind: &str, turn: &str) -> Value {
    json!({"timestamp":"2026-11-26T12:00:00Z","type":"event_msg","payload":{"type":kind,"turn_id":turn}})
}
fn item(body: Value) -> Value {
    json!({"timestamp":"2026-11-26T12:00:01Z","type":"response_item","payload":body})
}
fn ask(turn: &str) -> Value {
    item(
        json!({"type":"function_call","name":TOOL,"call_id":"call_A","arguments":json!({"questions":[{"title":"颜色？","options":["青","蓝"]},{"title":"补充？"}]}).to_string(),"internal_chat_message_metadata_passthrough":{"turn_id":turn}}),
    )
}
fn output(accepted: bool) -> Value {
    item(
        json!({"type":"function_call_output","call_id":"call_A","output":json!({"accepted":accepted}).to_string()}),
    )
}
fn reply(title: &str, index: usize) -> Value {
    let body = json!([{"questionItemId":json!([TOOL,"call_A",index]).to_string(),"question":title,"answer":"青"}]);
    item(
        json!({"type":"message","role":"user","content":[{"type":"input_text","text":format!("{OPEN}\n{body}\n{CLOSE}")}]}),
    )
}
#[test]
fn only_accepted_questions_from_the_current_turn_can_appear() {
    let mut r = Rollout {
        turn: "B".into(),
        ..Default::default()
    };
    r.record(&event("task_started", "A"));
    r.record(&ask("A"));
    r.record(&output(true));
    r.record(&event("task_started", "B"));
    r.record(&ask("A"));
    r.record(&output(true));
    assert_eq!(r.cards("s").count(), 0);
    r.record(&ask("B"));
    r.record(&output(false));
    assert_eq!(r.cards("s").count(), 0);
    r.record(&ask("B"));
    assert_eq!(r.cards("s").count(), 0);
    r.record(&output(true));
    let cards: Vec<_> = r.cards("s").map(|(_, card)| card).collect();
    assert_eq!(cards.len(), 2);
    let forms = r.forms("s");
    assert_eq!(forms.len(), 1);
    assert!(forms[0].2);
    assert_eq!(
        forms[0].1["questions"],
        json!([cards[0]["questions"][0], cards[1]["questions"][0]])
    );
    assert_eq!(cards[0]["questions"][0]["options"][1]["label"], "蓝");
    assert_eq!(cards[1]["questions"][0]["options"], json!([]));
    assert_eq!(cards[0]["answersQuestion"], false);
    assert_eq!(cards[0]["answerFix"], "openCodexQuestion");
    r.record(&event("task_complete", "A"));
    r.record(&reply("其他问题", 0));
    assert_eq!(r.cards("s").count(), 2);
    r.record(&reply("颜色？", 0));
    assert_eq!(r.cards("s").count(), 1);
    assert!(!r.forms("s")[0].2);
    assert_ne!(r.forms("s")[0].0, forms[0].0);
    r.record(&event("turn_aborted", "B"));
    assert_eq!(r.cards("s").count(), 0);
}
#[test]
fn restart_recovers_live_turn_and_retries_only_whole_appended_lines() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("rollout-fixture.jsonl");
    let mut file = File::create(&path).unwrap();
    let header = json!({"type":"session_meta","payload":{"id":"session","source":"vscode","originator":"Codex Desktop"}});
    for value in [
        header,
        event("task_started", "A"),
        ask("A"),
        output(true),
        event("task_complete", "A"),
        event("task_started", "B"),
        ask("B"),
        output(true),
    ] {
        writeln!(file, "{value}").unwrap();
    }
    let mut r = Rollout::default();
    assert!(r.refresh(&path, "different-session", "B").is_none());
    r.refresh(&path, "session", "B").unwrap();
    assert_eq!(r.cards("session").count(), 2);
    write!(file, "{}", reply("补充？", 1)).unwrap();
    r.refresh(&path, "session", "B").unwrap();
    assert_eq!(r.cards("session").count(), 2);
    writeln!(file).unwrap();
    r.refresh(&path, "session", "B").unwrap();
    assert_eq!(r.cards("session").count(), 1);
    writeln!(file, "{}", event("task_started", "C")).unwrap();
    r.refresh(&path, "session", "C").unwrap();
    assert_eq!(r.cards("session").count(), 0);
}

#[test]
fn desktop_object_answer_settles_the_matching_card_without_touching_its_sibling() {
    let mut r = Rollout {
        turn: "B".to_owned(),
        ..Default::default()
    };
    for value in [event("task_started", "B"), ask("B"), output(true)] {
        r.record(&value);
    }
    let body = json!({"questionItemId":json!([TOOL,"call_A",1]).to_string(),"question":"补充？","answer":"自填答案"});
    let mut message = item(
        json!({"type":"message","role":"user","content":[{"type":"input_text","text":format!("{OPEN}{body}{CLOSE}")}],"internal_chat_message_metadata_passthrough":{"turn_id":"A"}}),
    );
    r.record(&message);
    assert_eq!(r.cards("s").count(), 2);
    message["payload"]["internal_chat_message_metadata_passthrough"]["turn_id"] = json!("B");
    r.record(&message);
    assert_eq!(r.cards("s").count(), 1);
    assert_eq!(
        r.cards("s").next().unwrap().1["questions"][0]["question"],
        "颜色？"
    );
}

#[test]
fn fast_check_replays_live_form_and_rejects_replacement_or_other_turn() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-check.jsonl");
    let header = json!({"type":"session_meta","payload":{"id":"session","source":"vscode","originator":"Codex Desktop"}});
    let data = [
        header,
        event("task_started", "B"),
        item(json!({"type":"reasoning","value":"before"})),
        ask("B"),
        output(true),
    ];
    let initial: String = data.iter().map(|v| format!("{v}\n")).collect();
    std::fs::write(&path, &initial).unwrap();
    let mut r = Rollout::default();
    r.refresh(&path, "session", "B").unwrap();
    let mark = r.checkpoint().unwrap();
    let resume = |turn: &str| {
        let mut fresh = Rollout::default();
        fresh.refresh_from(&path, "session", turn, Some(&mark))?;
        Some(fresh.forms("session"))
    };
    assert_eq!(resume("B").unwrap(), r.forms("session"));
    assert!(resume("A").is_none());
    std::fs::write(&path, initial.replace("before", "edited")).unwrap();
    assert!(resume("B").is_none());
    std::fs::write(&path, format!("{initial}{}\n", reply("颜色？", 0))).unwrap();
    assert!(!resume("B").unwrap()[0].2);
    std::fs::write(&path, format!("{initial}{}\n", event("task_complete", "B"))).unwrap();
    assert!(resume("B").unwrap().is_empty());
}

#[test]
fn order_is_numeric_and_malformed_siblings_never_enable_submit() {
    let mut r = Rollout {
        turn: "B".to_owned(),
        ..Default::default()
    };
    r.record(&event("task_started", "B"));
    let mut questions = (0..12)
        .map(|i| json!({"title":format!("Page {i}")}))
        .collect::<Vec<_>>();
    let batch = |qs: &[Value]| {
        item(
            json!({"type":"function_call","name":TOOL,"call_id":"call_A","arguments":json!({"questions":qs}).to_string()}),
        )
    };
    r.record(&batch(&questions));
    r.record(&output(true));
    let forms = r.forms("s");
    assert_eq!(forms.len(), 1);
    assert!(forms[0].2);
    for i in 0..12 {
        assert_eq!(forms[0].1["questions"][i]["question"], format!("Page {i}"));
    }
    r.record(&event("turn_aborted", "B"));
    r.record(&event("task_started", "B"));
    questions[8] = json!({"title":""});
    r.record(&batch(&questions));
    r.record(&output(true));
    assert!(!r.forms("s")[0].2);
}
