use super::*;

#[test]
fn workbench_follows_desktop_questions_without_installing_hooks_and_honors_switches() {
    let temp = tempfile::tempdir().unwrap();
    let mut runtime = isolated(temp.path());
    let initial = runtime.request("snapshot", json!({})).unwrap();
    assert!(initial["connection"]
        .get("codexDesktopQuestionObserver")
        .is_none());
    runtime.observe_workbench_questions().unwrap();

    let steps = [
        ("request_snapshot", json!({}), true),
        (
            "set_setting",
            json!({"key":"answerInHud","value":false}),
            false,
        ),
        (
            "set_setting",
            json!({"key":"answerInHud","value":true}),
            true,
        ),
        (
            "set_setting",
            json!({"key":"answerOff","value":["codex-desktop"]}),
            false,
        ),
        (
            "set_setting",
            json!({"key":"answerOff","value":["codex"]}),
            true,
        ),
        (
            "set_provider",
            json!({"id":"codex-desktop","enabled":false}),
            false,
        ),
        (
            "set_provider",
            json!({"id":"codex-desktop","enabled":true}),
            true,
        ),
    ];
    for (method, args, active) in steps {
        let snapshot = runtime.request(method, args).unwrap();
        let connection = &snapshot["connection"];
        assert_eq!(connection["codexDesktopQuestionObserver"], active);
        assert_eq!(connection["clientHooks"]["enabled"], false);
        assert_eq!(connection["clientHooks"]["installable"], false);
    }
    let handle = runtime.hooks_handle();
    let mut hooks = handle.lock().unwrap();
    assert!(hooks.set_enabled(true).is_err());
    hooks.set_enabled(false).unwrap();
    assert_eq!(hooks.workbench_questions_active(), Some(true));
    hooks.stop();
    assert_eq!(hooks.workbench_questions_active(), None);
}

#[test]
fn workbench_only_observes_installed_deepseek_channel_when_answers_enabled() {
    let temp = tempfile::tempdir().unwrap();
    let mut runtime = isolated(temp.path());
    runtime.observe_workbench_questions().unwrap();
    let snapshot = runtime.request("snapshot", json!({})).unwrap();
    assert_eq!(
        snapshot["connection"]["deepseekPluginRequestObserver"],
        false
    );
    let data = temp.path().join("app-data");
    let channel = deepseek_plugin::DeepSeekChannel::new(deepseek_plugin::channel_directory(&data));
    assert!(!channel.directory().exists());
    channel
        .prepare_plugin(&deepseek_plugin::plugin_directory(&data))
        .unwrap();
    let session = "session-test";
    fs::write(
        channel.directory().join("sessions/session-test.json"),
        b"{}",
    )
    .unwrap();
    let ask = channel.directory().join("asks/check.json");
    fs::write(
        &ask,
        json!({"kind":"approval","sessionId":session,"id":"check","toolName":"test"}).to_string(),
    )
    .unwrap();
    for (method, params, expected) in [
        ("snapshot", json!({}), true),
        (
            "set_setting",
            json!({"key":"answerInHud","value":false}),
            false,
        ),
        (
            "set_setting",
            json!({"key":"answerInHud","value":true}),
            true,
        ),
        (
            "set_setting",
            json!({"key":"answerOff","value":["deepseek"]}),
            false,
        ),
        (
            "set_setting",
            json!({"key":"answerOff","value":["codex-desktop"]}),
            true,
        ),
        (
            "set_provider",
            json!({"id":"deepseek","enabled":false}),
            false,
        ),
        (
            "set_provider",
            json!({"id":"deepseek","enabled":true}),
            true,
        ),
    ] {
        let mut snapshot = runtime.request(method, params).unwrap();
        assert_eq!(
            snapshot["connection"]["deepseekPluginRequestObserver"],
            expected
        );
        assert_eq!(snapshot["connection"]["clientHooks"]["enabled"], false);
        let shows = |s: &Value| {
            s["approvals"]
                .as_array()
                .unwrap()
                .iter()
                .any(|a| a["id"] == "deepseek-plugin:check")
        };
        if expected {
            let limit = std::time::Instant::now() + std::time::Duration::from_secs(5);
            while !shows(&snapshot) && std::time::Instant::now() < limit {
                std::thread::sleep(std::time::Duration::from_millis(30));
                snapshot = runtime.request("request_snapshot", json!({})).unwrap();
            }
        }
        assert_eq!(shows(&snapshot), expected);
        assert!(
            !ask.with_extension("answer").exists(),
            "a pending approval must not write a decision"
        );
        assert!(
            ask.is_file(),
            "disabling HUD answers leaves Harness's question alone"
        );
    }
    channel.clear().unwrap();
    let snapshot = runtime.request("request_snapshot", json!({})).unwrap();
    assert_eq!(
        snapshot["connection"]["deepseekPluginRequestObserver"],
        false
    );
    assert!(!snapshot["approvals"]
        .as_array()
        .unwrap()
        .iter()
        .any(|approval| approval["id"] == "deepseek-plugin:check"));
}
