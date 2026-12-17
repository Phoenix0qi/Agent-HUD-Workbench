use super::*;
use std::sync::Barrier;

const SESSION: &str = "00000000-0000-4000-8000-000000000001";
const TURN: &str = "00000000-0000-4000-8000-000000000002";
const NEXT: &str = "00000000-0000-4000-8000-000000000003";

fn call() -> String {
    Uuid::new_v4().to_string()
}
fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn ask(owner: &HudQuestions, core: &Requests, session: &str, key: &str) -> Value {
    owner
        .ask(
            core,
            session,
            Some(TURN),
            &json!({"question":"要喝哪种茶？","options":["绿茶","红茶"]}),
            key,
        )
        .unwrap()
}
fn read(owner: &HudQuestions, session: &str, id: &str) -> Value {
    owner
        .result(session, Some(NEXT), &json!({"requestId":id,"waitMs":1200}))
        .unwrap()
}
fn decision(id: &str, body: Value) -> Value {
    json!({"kind":"answer","answers":{(id):body}})
}

#[test]
fn duplicate_calls_share_a_single_card_and_the_verified_origin_can_read_across_turns() {
    let owner = Arc::new(HudQuestions::default());
    let core = Requests::default();
    let token = call();
    let barrier = Arc::new(Barrier::new(5));
    let ids: Vec<_> = (0..4)
        .map(|_| {
            let (barrier, owner, core, token) =
                (barrier.clone(), owner.clone(), core.clone(), token.clone());
            std::thread::spawn(move || {
                barrier.wait();
                ask(&owner, &core, SESSION, &token)
            })
        })
        .collect();
    barrier.wait();
    let results: Vec<_> = ids.into_iter().map(|w| w.join().unwrap()).collect();
    let id = results[0]["requestId"].as_str().unwrap();
    assert!(results.iter().all(|r| r == &results[0]));
    let views = core.views(now());
    assert_eq!(views.len(), 1);
    assert_eq!(views[0]["source"], "codex");
    assert_eq!(views[0]["sessionId"], SESSION);
    assert_eq!(views[0]["turnId"], TURN);
    assert_eq!(views[0]["toolName"], "hud_ask_user");
    assert!(owner
        .result(NEXT, Some(TURN), &json!({"requestId":id}))
        .is_err());
    assert!(owner
        .ask(
            &core,
            NEXT,
            Some(TURN),
            &json!({"question":"相同标识"}),
            &token
        )
        .is_err());
    assert!(owner
        .ask(
            &core,
            SESSION,
            Some(TURN),
            &json!({"question":"不同的问题"}),
            &token
        )
        .is_err());
    core.answer(id, &decision(id, json!({"selected":["红茶"]})), now())
        .unwrap();
    assert!(core
        .answer(id, &decision(id, json!({"selected":["绿茶"]})), now())
        .is_err());
    let answered = read(&owner, SESSION, id);
    assert_eq!(
        answered,
        json!({"status":"answered","requestId":id,"answer":"红茶"})
    );
    assert_eq!(ask(&owner, &core, SESSION, &token), answered);
    assert_eq!(
        owner
            .answer_from_chat(SESSION, &json!({"requestId":id,"answer":"绿茶"}))
            .unwrap(),
        answered
    );
    assert_eq!(read(&owner, SESSION, id), answered);
    assert!(core.views(now()).is_empty());
    {
        let entries = owner.0.lock().unwrap();
        entries[id].result.lock().unwrap().as_mut().unwrap().0 = Instant::now() - KEEP;
    }
    assert!(owner
        .result(SESSION, Some(NEXT), &json!({"requestId":id}))
        .is_err());
}

#[test]
fn malformed_or_skipped_answers_leave_the_card_and_chinese_free_text_survives() {
    let owner = HudQuestions::default();
    let core = Requests::default();
    let r = owner
        .ask(
            &core,
            SESSION,
            Some(TURN),
            &json!({"question":"请填写花名"}),
            &call(),
        )
        .unwrap();
    let id = r["requestId"].as_str().unwrap();
    for d in [
        json!({"kind":"answer","answers":{}}),
        decision(id, json!({"selected":[]})),
        decision(id, json!({"selected":["未知"]})),
        decision(id, json!({"selected":[],"custom":"  "})),
        decision(id, json!({"selected":[],"custom":"香","extra":1})),
        decision(id, json!({"selected":[],"custom":"x".repeat(4001)})),
        decision("foreign-key", json!({"selected":[],"custom":"香"})),
    ] {
        assert!(core.answer(id, &d, now()).is_err());
        assert!(core.deadline(id).is_some());
    }
    let answer = "桂花\n木兰 🌼";
    core.answer(
        id,
        &decision(id, json!({"selected":[],"custom":answer})),
        now(),
    )
    .unwrap();
    assert_eq!(read(&owner, SESSION, id)["answer"], answer);
}

#[test]
fn other_questions_remain_usable_while_polling_and_shutdown_closes_waiters() {
    let owner = Arc::new(HudQuestions::default());
    let core = Requests::default();
    let r = ask(&owner, &core, SESSION, &call());
    let id = r["requestId"].as_str().unwrap().to_owned();
    let waiter = {
        let (owner, id) = (owner.clone(), id.clone());
        std::thread::spawn(move || read(&owner, SESSION, &id))
    };
    let next = ask(&owner, &core, NEXT, &call());
    let other = next["requestId"].as_str().unwrap();
    core.answer(other, &decision(other, json!({"selected":["绿茶"]})), now())
        .unwrap();
    assert_eq!(read(&owner, NEXT, other)["answer"], "绿茶");
    core.answer(&id, &json!({"kind":"leave"}), now()).unwrap();
    assert_eq!(waiter.join().unwrap()["status"], "cancelled");
    let open = ask(&owner, &core, SESSION, &call());
    let open = open["requestId"].as_str().unwrap();
    owner.close();
    owner.close();
    assert!(core.views(now()).is_empty());
    assert!(owner
        .result(SESSION, None, &json!({"requestId":open}))
        .is_err());
    assert!(owner
        .result(NEXT, None, &json!({"requestId":other}))
        .is_err());
}

#[test]
fn enforces_limits_and_expires_under_shorter_core_preference() {
    let owner = HudQuestions::default();
    let core = Requests::default();
    for bad in [
        json!({"question":" "}),
        json!({"question":"x","sessionId":"forged"}),
        json!({"question":"x","options":["a"," a "]}),
        json!({"question":"x","options":["\0"]}),
        json!({"question":"x","options":vec!["";9]}),
    ] {
        assert!(owner
            .ask(&core, SESSION, Some(TURN), &bad, &call())
            .is_err());
    }
    core.set_hold_ms(6_000_000);
    let a = ask(&owner, &core, SESSION, &call());
    let a = a["requestId"].as_str().unwrap();
    assert!(core.deadline(a).unwrap() <= now() + 600_000);
    core.set_hold_ms(5_000_000);
    assert!(core.deadline(a).unwrap() <= now() + 600_000);
    core.set_hold_ms(25);
    let b = ask(&owner, &core, SESSION, &call());
    let b = b["requestId"].as_str().unwrap();
    assert_eq!(read(&owner, SESSION, b)["status"], "expired");
    assert_eq!(read(&owner, SESSION, a)["status"], "expired");
    assert_eq!(core.deadline(b), None);
    for bad in [
        json!({"requestId":b,"sessionId":"forged"}),
        json!({"requestId":b,"waitMs":12001}),
    ] {
        assert!(owner.result(SESSION, None, &bad).is_err());
    }
    owner.close();
}

#[test]
fn chat_settles_the_hud_card_and_other_calls_observe_its_original_text() {
    let owner = HudQuestions::default();
    let core = Requests::default();
    let origin = ask(&owner, &core, SESSION, &call());
    let id = origin["requestId"].as_str().unwrap();
    let chat = |session: &str, text: &str| {
        owner.answer_from_chat(session, &json!({"requestId":id,"answer":text}))
    };
    assert!(chat(NEXT, "不是我的题").is_err());
    for args in [
        json!({"requestId":id,"answer":""}),
        json!({"requestId":id,"answer":42}),
        json!({"requestId":id,"answer":"绿茶","sessionId":SESSION}),
        json!({"requestId":"codex-rollout-question:test","answer":"错题"}),
    ] {
        assert!(owner.answer_from_chat(SESSION, &args).is_err());
    }
    assert_eq!(core.views(now()).len(), 1);
    let text = "  桂花\n木兰 🌼  ";
    let first = chat(SESSION, text).unwrap();
    assert_eq!(
        first,
        json!({"requestId":id,"status":"answered","answer":text})
    );
    assert!(core.views(now()).is_empty());
    assert_eq!(chat(SESSION, "红茶").unwrap(), first);
    assert_eq!(
        owner
            .answer_from_hud(id, &decision(id, json!({"selected":["绿茶"]})))
            .unwrap(),
        first
    );
    assert_eq!(read(&owner, SESSION, id), first);
}

#[test]
fn late_chat_answers_keep_expiry_and_cancellation_final() {
    let owner = HudQuestions::default();
    let core = Requests::default();
    let r = ask(&owner, &core, SESSION, &call());
    let id = r["requestId"].as_str().unwrap();
    core.answer(id, &json!({"kind":"leave"}), now()).unwrap();
    let later = |id: &str| {
        owner
            .answer_from_chat(SESSION, &json!({"requestId":id,"answer":"红茶"}))
            .unwrap()
    };
    assert_eq!(later(id), json!({"requestId":id,"status":"cancelled"}));
    core.set_hold_ms(15);
    let r = ask(&owner, &core, SESSION, &call());
    let id = r["requestId"].as_str().unwrap();
    assert_eq!(read(&owner, SESSION, id)["status"], "expired");
    assert_eq!(later(id), json!({"requestId":id,"status":"expired"}));
    assert!(core.views(now()).is_empty());
}

#[test]
fn two_surfaces_racing_receive_one_actual_winner() {
    let owner = HudQuestions::default();
    let core = Requests::default();
    for _ in 0..12 {
        let r = ask(&owner, &core, SESSION, &call());
        let id = r["requestId"].as_str().unwrap();
        let barrier = Barrier::new(2);
        std::thread::scope(|s| {
            let hud = s.spawn(|| {
                barrier.wait();
                owner
                    .answer_from_hud(id, &decision(id, json!({"selected":["红茶"]})))
                    .unwrap()
            });
            barrier.wait();
            let chat = owner
                .answer_from_chat(SESSION, &json!({"requestId":id,"answer":"绿茶"}))
                .unwrap();
            assert_eq!(chat, hud.join().unwrap());
            assert!(chat["answer"] == "红茶" || chat["answer"] == "绿茶");
            assert_eq!(chat, read(&owner, SESSION, id));
            assert!(core.views(now()).is_empty());
        });
    }
}
