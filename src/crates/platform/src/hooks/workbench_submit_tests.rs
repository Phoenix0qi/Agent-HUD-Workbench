use super::*;
use serde_json::json;
use std::{fs::File, io::Write};

#[test]
fn explicit_submission_waits_for_exact_receipt_and_refuses_duplicate_prompts() {
    let dir = tempfile::tempdir().unwrap();
    let mut file = File::create(dir.path().join("rollout-fixture.jsonl")).unwrap();
    let path = dir
        .path()
        .join("rollout-fixture.jsonl")
        .canonicalize()
        .unwrap();
    let session = "11111111-2222-4333-8444-555555555555";
    let turn = "turn-A";
    let title = "选哪一个？";
    let events = [
        json!({"type":"session_meta","payload":{"id":session,"originator":"Codex Desktop","source":"vscode"}}),
        json!({"timestamp":"2026-11-26T12:00:00Z","type":"event_msg","payload":{"type":"task_started","turn_id":turn}}),
        json!({"timestamp":"2026-11-26T12:01:00Z","type":"response_item","payload":{"type":"function_call","name":"request_user_input_async","call_id":"call_A","arguments":json!({"questions":[{"title":title,"options":["青","蓝"]}]}).to_string()}}),
        json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_A","output":json!({"accepted":true}).to_string()}}),
        json!({"type":"response_item","payload":{"type":"function_call","name":"request_user_input_async","call_id":"call_B","arguments":json!({"questions":[{"title":"另一道尚未回答的题"}]}).to_string()}}),
        json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_B","output":json!({"accepted":true}).to_string()}}),
    ];
    for e in events {
        writeln!(file, "{e}").unwrap();
    }
    let mut r = Rollout::default();
    r.refresh(&path, session, turn).unwrap();
    let (id, view) = r.cards(session).next().unwrap();
    let key = view["questions"][0]["answerKey"]
        .as_str()
        .unwrap()
        .to_owned();
    let target = Target {
        id: id.clone(),
        complete: true,
        prefix: None,
        view: view.clone(),
        root: dir.path().canonicalize().unwrap(), // plain directory
        path,
        turn: turn.into(),
    };
    let bridge = Bridge::default();
    let requests = Requests::default();
    let mut enabled = view.clone();
    enabled["answersQuestion"] = true.into();
    let _ticket = requests
        .register_native(id.clone(), enabled, super::super::now_ms())
        .unwrap();
    let mut state = bridge.0.lock().unwrap();
    state.targets = vec![target.clone()];
    drop(state);
    let check = |k: &str| {
        bridge.check(
            id.clone(),
            session.to_owned(),
            k.to_owned(),
            requests.clone(),
        )
    };
    assert!(check("other").run(false, |_| panic!("wrong key")).is_err());
    let attempts = std::cell::Cell::new(0);
    let verified = check(&key)
        .run(false, |_| {
            attempts.set(attempts.get() + 1);
            if attempts.get() == 1 {
                Err("not painted".into())
            } else {
                Ok(true)
            }
        })
        .unwrap();
    assert_eq!(verified["id"], id);
    assert_eq!(verified["answersQuestion"], true);
    assert!(requests.deliveries(super::super::now_ms()).is_empty());
    assert_eq!(attempts.get(), 2);
    // Opening a thread returns before the original form has mounted. A
    // recent positive scan from the previous page cannot authorize a send.
    bridge.0.lock().unwrap().last_scan = Some(Instant::now());
    let probes = std::cell::Cell::new(0);
    let failure = check(&key)
        .run(true, |_| {
            probes.set(probes.get() + 1);
            Err("ambiguous".into())
        })
        .unwrap_err();
    assert_eq!(failure, "ambiguous");
    assert_eq!(probes.get(), 1);
    let reloaded = check(&key)
        .run(true, |_| {
            probes.set(probes.get() + 1);
            Ok(probes.get() > 4)
        })
        .unwrap();
    assert_eq!(probes.get(), 5);
    assert_eq!(reloaded["id"], id);
    assert_eq!(reloaded["questions"], view["questions"]);
    assert!(requests.deliveries(super::super::now_ms()).is_empty());
    let decision = json!({"kind":"answer","answers":{key.clone():{"selected":["青"]}}});
    let send = bridge.prepare(&id, decision, requests.clone());
    assert!(send
        .deliver(&[target.clone(), target.clone()], |_, _, _, _| panic!(
            "ambiguous question"
        ))
        .is_err());
    let lost = send.deliver(std::slice::from_ref(&target), |_, _, _, _| {
        Err("The original control disappeared before Send".into())
    });
    assert!(lost.is_err());
    assert!(requests.deliveries(super::super::now_ms()).is_empty());
    assert!(!bridge.0.lock().unwrap().attempted.contains(&id));
    send.deliver(std::slice::from_ref(&target),|view,_,verify,on_send| {
        assert_eq!(view["sessionId"],session);
        assert!(verify());
        bridge.sync(Vec::new(),&requests);
        assert!(!verify(),"disabling Desktop questions must withdraw the route");
        bridge.0.lock().unwrap().targets=vec![target.clone()];
        assert!(verify());
        on_send();
        let payload=json!([{"questionItemId":key,"question":title,"answer":"青"}]);
        let record=json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":format!("<send_user_message_question_reply>{payload}</send_user_message_question_reply>")}],"internal_chat_message_metadata_passthrough":{"turn_id":turn}}});
        writeln!(file,"{record}").unwrap();
        Ok(())
    }).unwrap();
    assert_eq!(
        requests.deliveries(super::super::now_ms())[0]["state"],
        "confirmed"
    );
    assert!(requests.views(super::super::now_ms()).is_empty());
    r.refresh(&target.path, session, turn).unwrap();
    let remaining = r.cards(session).collect::<Vec<_>>();
    assert_eq!(remaining.len(), 1);
    assert_eq!(
        remaining[0].1["questions"][0]["question"],
        "另一道尚未回答的题"
    );
    assert!(send
        .deliver(&[target], |_, _, _, _| panic!("duplicate submission"))
        .is_err());
}

#[test]
fn only_uniquely_identified_available_controls_allow_direct_submission() {
    let target = |id: &str, session: &str, title: &str| Target {
        id: id.into(),
        complete: true,
        prefix: None,
        turn: "turn".into(),
        root: PathBuf::new(),
        path: PathBuf::new(),
        view: json!({"sessionId":session,"questions":[{"question":title,"options":[]}]}),
    };
    let a = target("a", "chat1", "A");
    let mut duplicate = a.clone();
    duplicate.view["questions"][0]["options"] = json!([{"label":"Yes"},{"label":"Yes"}]);
    assert!(ready_questions(&[duplicate], |_| true).is_empty());
    let b = target("b", "chat2", "B");
    let ready = ready_questions(&[a.clone(), b.clone()], |v| v["sessionId"] == "chat1");
    assert!(ready.contains("a"));
    assert!(!ready.contains("b"));
    assert!(ready_questions(&[a.clone(), b], |_| false).is_empty());
    for other in [target("b", "chat2", "A"), target("c", "chat1", "A")] {
        assert!(ready_questions(&[a.clone(), other], |_| true).is_empty());
    }
    let c = target("c", "chat1", "C");
    let ready = ready_questions(&[a.clone(), c.clone()], |view| {
        view["questions"][0]["question"] == "C"
    });
    assert_eq!(ready, HashSet::from(["c".to_owned()]));
    let batched = Target {
        complete: false,
        ..c
    };
    assert!(
        ready_questions(&[a, batched], |view| view["questions"][0]["question"]
            == "C")
        .is_empty()
    );
}

#[test]
fn locating_opens_no_answer_route_until_verified_and_never_replays_an_attempt() {
    let title = "确认操作？";
    let card = Target {
        id: "codex-rollout-question:form".into(),
        complete: true,
        prefix: None,
        turn: "turn-a".into(),
        root: PathBuf::new(),
        path: PathBuf::new(),
        view: json!({
            "source":"codex","kind":"question","toolName":"request_user_input_async",
            "sessionId":"owner","title":title,"answerFix":"openCodexQuestion",
            "answersQuestion":false, "questions":[{"question":title,"options":[{"label":"是"}],
                "multiSelect":false,"answerKey":"ticket"}]
        }),
    };
    let decision = json!({"kind":"answer","answers":{"ticket":{"selected":["是"]}}});
    let requests = Requests::default();
    let now = super::super::now_ms();
    let _ticket = requests
        .register_native(card.id.clone(), card.view.clone(), now)
        .unwrap();
    let bridge = Bridge::without_probe();
    let view = || requests.views(now)[0].clone();
    let allowed = || requests.checked(&card.id, &decision, now).is_ok();
    let sync = || bridge.sync(vec![card.clone()], &requests);
    assert!(!allowed());
    sync();
    assert_eq!(view()["answerFix"], "locateCodexQuestion");
    assert!(!allowed());
    bridge.0.lock().unwrap().ready.insert(card.id.clone());
    sync();
    assert!(allowed());
    // A second indistinguishable title removes access. Regaining uniqueness
    // does not restore a stale positive UI Automation probe.
    bridge.sync(vec![], &requests);
    assert_eq!(view()["answerFix"], "openCodexQuestion");
    assert!(!allowed());
    sync();
    assert!(!allowed());
    {
        let mut state = bridge.0.lock().unwrap();
        state.ready.insert(card.id.clone());
        state.attempted.insert(card.id.clone());
    }
    sync();
    assert!(!allowed());
    bridge.sync(vec![], &requests);
    sync();
    assert_eq!(view()["answerFix"], "openCodexQuestion");
    assert!(bridge.0.lock().unwrap().attempted.contains(&card.id));
    assert!(!allowed());
}

#[test]
fn mixed_form_sends_only_the_complete_batch_and_waits_for_both_receipts() {
    let root = tempfile::tempdir().unwrap();
    let sessions = root.path().join("sessions");
    crate::os::private_directory(&sessions).unwrap();
    let path = sessions.join("rollout-pair.jsonl");
    let mut file = File::create(&path).unwrap();
    let (session, turn) = ("11111111-2222-4333-8444-555555555555", "active");
    let qs = json!({"questions":[{"title":"名称？"},{"title":"何时？","options":["现在","以后"]}]});
    for row in [
        json!({"type":"session_meta","payload":{"id":session,"source":"vscode","originator":"Codex Desktop"}}),
        json!({"type":"event_msg","payload":{"type":"task_started","turn_id":turn}}),
        json!({"type":"response_item","payload":{"type":"function_call","name":"request_user_input_async","call_id":"call_pair","arguments":qs.to_string()}}),
        json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_pair","output":json!({"accepted":true}).to_string()}}),
    ] {
        writeln!(file, "{row}").unwrap();
    }
    let mut r = Rollout::default();
    r.refresh(&path, session, turn).unwrap();
    let (id, view, complete) = r.forms(session).pop().unwrap();
    let keys = view["questions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|q| q["answerKey"].as_str().unwrap().to_owned())
        .collect::<Vec<_>>();
    let target = Target {
        id: id.clone(),
        complete,
        view: view.clone(),
        path: path.canonicalize().unwrap(),
        root: sessions.canonicalize().unwrap(),
        turn: turn.into(),
        prefix: r.checkpoint(),
    };
    let requests = Requests::default();
    let _ticket = requests
        .register_native(id.clone(), view, super::super::now_ms())
        .unwrap();
    let bridge = Bridge::without_probe();
    let items = [target];
    bridge.sync(items.to_vec(), &requests);
    assert!(requests.views(super::super::now_ms())[0]["answerFix"] == "locateCodexQuestion");
    let card = bridge
        .check(
            id.clone(),
            session.into(),
            keys[0].clone(),
            requests.clone(),
        )
        .run(false, |_| Ok(true))
        .unwrap();
    assert_eq!(card["questions"].as_array().unwrap().len(), 2);
    let mut answer =
        json!({"kind":"answer","answers":{(keys[0].clone()):{"selected":[],"custom":"新的文件"}}});
    let partial = bridge.prepare(&id, answer.clone(), requests.clone());
    assert!(partial
        .deliver(&items, |_, _, _, _| panic!("no partial send"))
        .is_err());
    answer["answers"][&keys[1]] = json!({"selected":["以后"]});
    let full = bridge.prepare(&id, answer, requests.clone());
    let mut calls = 0;
    full.deliver(&items,|_,_,verify,on_send|{
        assert!(verify()); on_send();calls+=1;
        let payload=json!([{"questionItemId":keys[0],"question":"名称？","answer":"新的文件"},{"questionItemId":keys[1],"question":"何时？","answer":"以后"}]);
        let receipt=json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":format!("<send_user_message_question_reply>{payload}</send_user_message_question_reply>")}],"internal_chat_message_metadata_passthrough":{"turn_id":turn}}});
        writeln!(file,"{receipt}").unwrap();Ok(())
    }).unwrap();
    assert_eq!(calls, 1);
    assert!(requests.views(super::super::now_ms()).is_empty());
    assert!(full
        .deliver(&items, |_, _, _, _| panic!("duplicate"))
        .is_err());
}
