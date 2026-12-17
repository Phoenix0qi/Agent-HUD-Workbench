use super::*;

#[test]
fn gates_on_live_workbench_and_both_user_settings_without_desktop_observer() {
    let app = "app.agenthud.sessionchat";
    let snapshot = json!({
        "mode":"live","connection":{"status":"connected","codexDesktopQuestionObserver":false},
        "settings":{"hudTools":true,"answerInHud":true,"answerOff":["codex"],"agentMessages":false},
        "clients":[{"id":"codex-desktop","enabled":true},{"id":"codex","enabled":true}]
    });
    assert!(available(app, &snapshot));
    assert!(!available("app.agenthud", &snapshot));
    for (key, value) in [
        ("/mode", json!("demo")),
        ("/connection/status", json!("disconnected")),
        ("/settings/hudTools", json!(false)),
        ("/settings/answerInHud", json!(false)),
        ("/settings/answerOff", json!(["codex-desktop"])),
        ("/clients/0/enabled", json!(false)),
    ] {
        let mut changed = snapshot.clone();
        *changed.pointer_mut(key).unwrap() = value;
        assert!(!available(app, &changed), "{key}");
    }
}

#[test]
fn lists_only_when_enabled_preserving_other_groups_and_hiding_routing_fields() {
    let gate = Gate::default();
    let original = json!({"tools":[{"name":"list_sessions"}]});
    let mut catalog = original.clone();
    gate.append_tools(&mut catalog);
    assert_eq!(catalog, original);
    *gate.0.lock().unwrap() = true;
    gate.append_tools(&mut catalog);
    let tools = catalog["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 4);
    assert_eq!(tools[0], original["tools"][0]);
    assert_eq!(tools[1]["name"], ASK);
    assert_eq!(tools[1]["readOnly"], false);
    assert_eq!(tools[2]["name"], RESULT);
    assert_eq!(tools[2]["readOnly"], true);
    assert_eq!(tools[3]["name"], ANSWER);
    assert_eq!(tools[3]["readOnly"], false);
    assert_eq!(
        tools[3]["inputSchema"]["required"],
        json!(["requestId", "answer"])
    );
    for tool in &tools[1..] {
        assert!(handles(&tool["name"]));
        let schema = &tool["inputSchema"];
        assert_eq!(schema["additionalProperties"], false);
        let props = schema["properties"].as_object().unwrap();
        assert_eq!(props.len(), 2);
        assert!(props.keys().all(|key| matches!(
            key.as_str(),
            "question" | "options" | "requestId" | "waitMs" | "answer"
        )));
    }
    assert!(!handles(&tools[0]["name"]));
}

#[test]
fn uses_only_valid_codex_relay_identity_and_accepts_optional_turn() {
    let session = Uuid::new_v4().to_string();
    let turn = Uuid::new_v4().to_string();
    let named = json!({"client":"codex","sessionId":session.to_uppercase(),"turnId":turn});
    assert_eq!(caller(&named).unwrap(), (session.clone(), Some(turn)));
    let no_turn = json!({"client":"codex","sessionId":session});
    assert_eq!(caller(&no_turn).unwrap(), (session.clone(), None));
    for invalid in [
        Value::Null,
        json!({"client":"deepseek","sessionId":session}),
        json!({"client":"codex","sessionId":"wrong"}),
        json!({"client":"codex","sessionId":session,"turnId":5}),
        json!({"arguments":named,"parent":200}),
    ] {
        assert!(caller(&invalid).is_err());
    }
}

#[cfg(windows)]
mod windows;
