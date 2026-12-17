use super::{reply, ObserverMode};
use serde_json::json;

#[test]
fn question_only_accepts_known_streams_and_receipts_for_its_turn() {
    assert!(ObserverMode::Questions.supports_stream(&json!(11)));
    assert!(ObserverMode::Questions.supports_stream(&json!(13)));
    assert!(!ObserverMode::Questions.supports_stream(&json!(14)));
    assert!(!ObserverMode::PermissionsAndQuestions.supports_stream(&json!(13)));
    let method = super::pending::QUESTION_METHOD;
    for valid in [
        json!({"method":method,"result":{"result":{"turnId":"A"}}}),
        json!({"method":method,"result":{"turnId":"A"}}),
        json!({"result":{"turnId":"A"}}),
    ] {
        assert!(reply::confirms_question(&valid, Some("A")));
        assert!(!reply::confirms_question(&valid, Some("B")));
        assert!(!reply::confirms_question(&valid, None));
    }
    assert!(!reply::confirms_question(
        &json!({"method":"other","result":{"turnId":"A"}}),
        Some("A"),
    ));
}

#[test]
fn questions_only_uses_just_the_active_question_and_its_matching_reply() {
    let mut state = json!({
        "requests": [{
            "id": 7, "method": "mcpServer/elicitation/request",
            "params": {"threadId":"thread","mode":"form","_meta":{
                "codex_approval_kind":"mcp_tool_call","connector_id":"computer-use",
                "persist":["session"],"tool_params":{"app":"fixture"}}}
        }],
        "turns": [{"turnId":"turn","status":"inProgress","items":[{
            "type":"agentMessage","id":"call_fruit","questions":[
                {"title":"Which fruit?","options":["Lime","Plum"]},
                {"title":"Any detail?"}
            ]
        }]}]
    });
    // The current in-flight turn can live in the overlay of canonical history.
    state["turnHistory"] = json!({"kind":"canonical","history":{"islands":[],"entitiesByKey":{}}});
    let pending = |state: &serde_json::Value| {
        ObserverMode::Questions
            .pending(state, "thread", "owner")
            .unwrap()
    };
    assert_eq!(
        ObserverMode::PermissionsAndQuestions
            .pending(&state, "thread", "owner")
            .unwrap()
            .len(),
        3
    );
    let questions = pending(&state);
    assert_eq!(questions.len(), 2);
    assert!(questions.iter().all(|card| card.view["kind"] == "question"));
    for (index, (item, response)) in questions
        .iter()
        .zip([
            json!({"selected":["Lime"],"custom":"ripe"}),
            json!({"custom":"青柠"}),
        ])
        .enumerate()
    {
        let key = json!(["request_user_input_async", "call_fruit", index]).to_string();
        assert_eq!(item.request_id, key);
        assert_eq!(item.view["questions"][0]["answerKey"], key);
        let (method, wire) = reply::answer(
            item,
            &json!({"kind":"answer","answers":{(key.as_str()):response}}),
            &state,
        )
        .unwrap();
        assert_eq!(method, "thread-follower-steer-turn");
        let answered = json!({"type":"steeringUserMessage","status":"accepted","input":[{"type":"text","text":wire}]});
        assert_eq!(super::turns::answered_ids(&answered), vec![key]);
        assert!(wire
            .as_str()
            .unwrap()
            .contains(if index == 0 { "Lime, ripe" } else { "青柠" }));
        state["turns"][0]["items"]
            .as_array_mut()
            .unwrap()
            .push(answered);
        assert_eq!(pending(&state).len(), 1 - index);
    }
}
