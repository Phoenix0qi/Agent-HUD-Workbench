use super::*;

#[test]
fn a_target_reads_as_the_window_writes_it() {
    let session: UserTarget = serde_json::from_value(json!({
        "kind": "session", "client": "codex", "sessionId": "abc"
    }))
    .unwrap();
    assert_eq!(
        session,
        UserTarget::Session {
            client: "codex".into(),
            session_id: "abc".into()
        }
    );
    let new: UserTarget =
        serde_json::from_value(json!({"kind": "new", "client": "claude", "folder": ""})).unwrap();
    assert_eq!(
        new,
        UserTarget::New {
            client: "claude".into(),
            folder: String::new()
        }
    );
}

#[test]
fn a_claude_session_is_filed_where_it_started_not_where_it_went() {
    let session = |cwd: &str| {
        json!({
            "source": "claude",
            "cwd": cwd,
            "logPath": "/home/u/.claude/projects/-work-agent-hud-all/f95d.jsonl",
        })
    };
    assert_eq!(
        started_in(&session("/work/agent-hud-all/agent-hud-open/src")).as_deref(),
        Some("/work/agent-hud-all")
    );
    assert_eq!(
        started_in(&session("/work/agent-hud-all")).as_deref(),
        Some("/work/agent-hud-all")
    );
    assert_eq!(started_in(&session("/elsewhere")), None);
    let mut codex = session("/work/agent-hud-all/x");
    codex["source"] = json!("codex");
    assert_eq!(started_in(&codex), None);
}

#[test]
fn a_title_is_the_first_line_that_says_something() {
    assert_eq!(
        title_of("\n  \n  Fix the toggle row  \nmore"),
        "Fix the toggle row"
    );
    assert_eq!(title_of(&"x".repeat(200)).chars().count(), 80);
}
