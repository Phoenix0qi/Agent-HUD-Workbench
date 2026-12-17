use super::*;

#[test]
fn hud_search_crosses_the_display_cutoff_and_project_sources_precede_paging() {
    let dir = tempfile::tempdir().unwrap();
    let codex = dir.path().join(".codex/sessions");
    let claude = dir.path().join(".claude/projects/test");
    fs::create_dir_all(&codex).unwrap();
    fs::create_dir_all(&claude).unwrap();
    let now = Utc::now();
    let at = (now - chrono::Duration::hours(730)).to_rfc3339();
    let id = "11111111-1111-4111-8111-111111111111";
    let title = "分析 Agent HUD 桌面与 Android 方案";
    let text = rollout(
        id,
        &at,
        json!({"cwd":"delivery","originator":"Codex Desktop","source":"vscode"}),
        &[
            json!({"timestamp":at,"type":"event_msg","payload":{"type":"user_message","message":"different original prompt"}}),
        ],
    );
    fs::write(codex.join(format!("rollout-{id}.jsonl")), text).unwrap();
    let index = dir.path().join(".codex/session_index.jsonl");
    fs::write(
        &index,
        format!("{}\n", json!({"id":id,"thread_name":title})),
    )
    .unwrap();
    for n in 0..4 {
        let recent = json!({"sessionId":format!("recent-{n}"),"type":"user","cwd":"delivery","timestamp":now.to_rfc3339(),"uuid":format!("event-{n}"),"message":{"role":"user","content":"check"}});
        fs::write(
            claude.join(format!("recent-{n}.jsonl")),
            format!("{recent}\n"),
        )
        .unwrap();
    }
    let mut core = fixture(dir.path());
    core.provider_roots.push((index, "codex-index"));
    core.request("snapshot", json!({})).unwrap();
    // HUD validation of an older search result reads only its indexed
    // session head. A matching ID under another client is not an address.
    let head = core
        .request(
            "session_detail",
            json!({"source":"codex","id":id,"headOnly":true}),
        )
        .unwrap();
    assert_eq!(head.as_object().unwrap().len(), 1);
    assert_eq!(head["session"]["id"], id);
    assert_eq!(head["session"]["source"], "codex");
    let mismatch = core
        .request(
            "session_detail",
            json!({"source":"claude","id":id,"headOnly":true}),
        )
        .unwrap();
    assert_eq!(mismatch, json!({"session":null}));
    let month = core
        .request("sessions", json!({"scope":"month","search":title}))
        .unwrap();
    assert_eq!(month["total"], 0);
    for query in [title, "分析AgentHUD桌面与   android　方案"] {
        let result = core
            .request(
                "sessions",
                json!({"scope":"all","search":query,"includeTitleHints":true}),
            )
            .unwrap();
        assert_eq!(result["total"], 1);
        assert_eq!(result["items"][0]["id"], id);
        assert_eq!(result["items"][0]["title"], title);
        assert_eq!(result["projectSources"]["delivery"], json!({"codex":1}));
    }
    let preview = core
        .request("sessions", json!({"scope":"all","projectPreviewLimit":3}))
        .unwrap();
    assert_eq!(preview["items"].as_array().unwrap().len(), 3);
    assert!(preview["items"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["source"] == "claude"));
    assert_eq!(
        preview["projectSources"]["delivery"],
        json!({"codex":1, "claude":4})
    );
    let focused = core.request("sessions",json!({"scope":"all","sources":["codex"],"projects":["delivery"],"includeTitleHints":true})).unwrap();
    assert_eq!(focused["total"], 1);
    assert_eq!(focused["items"][0]["id"], id);
}

#[test]
fn hud_filters_search_full_index_and_count_direct_questions_before_preview() {
    let dir = tempfile::tempdir().unwrap();
    let sessions = dir.path().join(".codex/sessions");
    fs::create_dir_all(&sessions).unwrap();
    let mut core = fixture(dir.path());
    let now = Utc::now();
    let at = now.to_rfc3339();
    let ids = [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
        "44444444-4444-4444-8444-444444444444",
        "55555555-5555-4555-8555-555555555555",
    ];
    let mut names = String::new();
    for (i, id) in ids.iter().enumerate() {
        let project = if i == 4 {
            "delivery-other"
        } else {
            "delivery-project"
        };
        let title = [
            "Fix missing rows",
            "Run exports",
            "Compare totals",
            "Compare totals",
            "Fix missing rows",
        ][i];
        let mut rest = vec![
            json!({"timestamp":at,"type":"event_msg","payload":{"type":"task_started","turn_id":"turn"}}),
            json!({"timestamp":at,"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":title}]}}}),
        ];
        if i != 1 {
            rest.push(json!({"timestamp":at,"type":"event_msg","payload":{"type":"task_complete","turn_id":"turn"}}));
        }
        let text = rollout(
            id,
            &at,
            json!({"cwd":project,"originator":"Codex Desktop","source":"vscode"}),
            &rest,
        );
        fs::write(sessions.join(format!("rollout-{id}.jsonl")), text).unwrap();
        names.push_str(&format!(
            "{}\n",
            json!({"id":id,"thread_name":"Monthly delivery"})
        ));
    }
    let index = dir.path().join(".codex/session_index.jsonl");
    fs::write(&index, names).unwrap();
    core.provider_roots.push((index, "codex-index"));
    core.request("snapshot", json!({})).unwrap();
    let id = ids[3];
    let q = "hud-mcp-question:local-test";
    let _ticket = core
        .requests
        .register_native(
            q.into(),
            json!({"source":"codex","sessionId":id,"toolName":"hud_ask_user","kind":"question","questions":[{"answerKey":q,"question":"Choose","options":[{"label":"OK"}]}]}),
            now.timestamp_millis(),
        )
        .unwrap();
    let all = core
        .request("sessions", json!({"scope":"all","projectPreviewLimit":1}))
        .unwrap();
    assert_eq!(all["items"].as_array().unwrap().len(), 2);
    assert_eq!(all["stateCounts"], json!({"all":5,"waiting":1,"running":1}));
    let mut markers = json!({"scope":"all","projectPreviewLimit":1, "unreadSessions":[
        {"source":"codex","id":ids[1]}, {"source":"codex","id":ids[3]}, {"source":"codex","id":ids[3]},
        {"source":"claude","id":ids[0]}, {"source":"codex","id":ids[4]}
    ]});
    let summary = core.request("sessions", markers.clone()).unwrap();
    assert_eq!(
        summary["stateCounts"],
        json!({"all":5,"waiting":1,"running":1,"unread":3})
    );
    assert_eq!(
        summary["projectActivity"]["delivery-project"],
        json!({"running":1,"unread":2})
    );
    assert_eq!(
        summary["projectActivity"]["delivery-other"],
        json!({"running":0,"unread":1})
    );
    assert_eq!(summary["items"], all["items"]);
    markers["state"] = json!("unread");
    markers["search"] = json!("delivery-project");
    let filtered_unread = core.request("sessions", markers.clone()).unwrap();
    assert_eq!(filtered_unread["total"], 2);
    assert_eq!(
        filtered_unread["stateCounts"],
        json!({"all":4,"waiting":1,"running":1,"unread":2})
    );
    assert_eq!(filtered_unread["items"].as_array().unwrap().len(), 1);
    markers["unreadSessions"] = json!([]);
    assert_eq!(
        core.request("sessions", markers.clone()).unwrap()["total"],
        0
    );
    markers["unreadSessions"] = json!([{"id":"invalid"}]);
    assert!(core.request("sessions", markers).is_err());
    let filtered=core.request("sessions",json!({"scope":"all","search":"DELIVERY-PROJECT","state":"waiting","projectPreviewLimit":1})).unwrap();
    assert_eq!(
        filtered["stateCounts"],
        json!({"all":4,"waiting":1,"running":1})
    );
    assert_eq!(filtered["total"], 1);
    assert_eq!(filtered["projectCounts"], json!({"delivery-project":1}));
    assert_eq!(filtered["items"][0]["id"], id);
    assert_eq!(filtered["items"][0]["state"], "waiting");
    let waiting_hint = filtered["items"][0]["titleHint"].as_str().unwrap();
    assert!(waiting_hint.starts_with('#') && waiting_hint.ends_with(" · Compare totals"));
    let found = core
        .request(
            "sessions",
            json!({"scope":"all","search":waiting_hint,"state":"waiting","limit":1,"includeTitleHints":true}),
        )
        .unwrap();
    assert_eq!(found["total"], 1);
    assert_eq!(found["items"][0]["id"], id);
    assert_eq!(found["items"][0]["titleHint"], waiting_hint);
    let text = core
        .request(
            "sessions",
            json!({"scope":"all","search":"compare totals","projectPreviewLimit":1}),
        )
        .unwrap();
    assert_eq!(
        text["stateCounts"],
        json!({"all":2,"waiting":1,"running":0})
    );
    assert_eq!(text["projectCounts"], json!({"delivery-project":2}));
    let running = core
        .request(
            "sessions",
            json!({"scope":"all","state":"running","projectPreviewLimit":1}),
        )
        .unwrap();
    assert_eq!(running["items"][0]["id"], ids[1]);
    assert_eq!(running["items"][0]["titleHint"], "Run exports");
    let other = core
        .request(
            "sessions",
            json!({"scope":"all","search":"delivery-other","limit":1}),
        )
        .unwrap();
    assert!(other["items"][0].get("titleHint").is_none());
    core.requests
        .answer(
            q,
            &json!({"kind":"answer","answers":{q:{"selected":["OK"]}}}),
            now.timestamp_millis(),
        )
        .unwrap();
    let after = core
        .request(
            "sessions",
            json!({"scope":"all","state":"waiting","projectPreviewLimit":1}),
        )
        .unwrap();
    assert_eq!(after["total"], 0);
    assert_eq!(
        after["stateCounts"],
        json!({"all":5,"waiting":0,"running":1})
    );
    assert!(core
        .request("sessions", json!({"state":"surprise"}))
        .is_err());
}
