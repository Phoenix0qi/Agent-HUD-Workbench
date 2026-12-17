use super::*;

#[test]
fn pinned_projects_rank_filtered_rows_before_paging_without_reordering_day_totals() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join(".claude/projects/test");
    fs::create_dir_all(&folder).unwrap();
    let now = Utc::now();
    // The two "reports" projects have the same label and distinct directories.
    let alpha = "D:/hud-synthetic/alpha/reports";
    let beta = "D:/hud-synthetic/beta/reports";
    for (id, cwd, days) in [
        ("busy-1", "busy", 0),
        ("busy-2", "busy", 1),
        ("beta-1", beta, 2),
        ("beta-2", beta, 3),
        ("alpha-1", alpha, 4),
        ("alpha-2", alpha, 5),
        ("individual", alpha, 6),
        ("archived", alpha, 50),
    ] {
        let at = (now - chrono::Duration::days(days)).to_rfc3339();
        let entry = json!({"sessionId":id,"cwd":cwd,"type":"user","uuid":id,"timestamp":at,"message":{"role":"user","content":id}});
        fs::write(folder.join(format!("{id}.jsonl")), format!("{entry}\n")).unwrap();
    }
    let mut core = fixture(dir.path());
    core.request("snapshot", json!({})).unwrap();
    let ticket = "hud-mcp-question:pin-order";
    let _waiting = core.requests.register_native(
        ticket.into(),
        json!({"source":"claude","sessionId":"beta-2","toolName":"hud_ask_user","kind":"question","questions":[{"answerKey":ticket,"question":"Proceed?","options":[{"label":"OK"}]}]}),
        now.timestamp_millis(),
    ).unwrap();
    let ids = |page: &Value| {
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let original = core
        .request("sessions", json!({"scope":"month","limit":2}))
        .unwrap();
    assert_eq!(ids(&original), ["busy-1", "busy-2"]);
    let get = |core: &mut AgentHudCore, mut query: Value| {
        query["pinnedProjects"] = json!([
            r"\\?\D:\HUD-SYNTHETIC\ALPHA\REPORTS",
            beta,
            alpha,
            "missing"
        ]);
        query["pinnedSessions"] =
            json!([{"source":"claude","id":"individual"},{"source":"claude","id":"individual"}]);
        query["scope"] = json!("month");
        core.request("sessions", query).unwrap()
    };
    let first = get(&mut core, json!({"limit":2}));
    assert_eq!(ids(&first), ["individual", "alpha-1", "alpha-2"]);
    assert_eq!(first["nextOffset"], 2);
    assert_eq!(first["total"], 7);
    for metric in ["days", "projectCounts", "stateCounts"] {
        assert_eq!(first[metric], original[metric], "{metric}");
    }
    let second = get(&mut core, json!({"offset":2,"limit":2}));
    assert_eq!(ids(&second), ["beta-1", "beta-2"]);
    assert_eq!(second["nextOffset"], 4);
    let last = get(&mut core, json!({"offset":4,"limit":2}));
    assert_eq!(ids(&last), ["busy-1", "busy-2"]);
    assert!(last["nextOffset"].is_null());
    let preview = get(
        &mut core,
        json!({"projectPreviewLimit":1,"projectPreviewLimits":{beta.to_lowercase():2}}),
    );
    assert_eq!(
        ids(&preview),
        ["individual", "alpha-1", "beta-1", "beta-2", "busy-1"]
    );
    assert!(preview["nextOffset"].is_null());
    let filtered = get(
        &mut core,
        json!({"state":"waiting","search":"reports","sources":["claude"],"limit":1}),
    );
    assert_eq!(ids(&filtered), ["beta-2"]);
    assert_eq!(filtered["stateCounts"]["all"], 5);
    assert_eq!(filtered["total"], 1);
    let hidden = get(
        &mut core,
        json!({"sources":["codex"],"projectPreviewLimit":1}),
    );
    assert!(ids(&hidden).is_empty());

    for invalid in [json!("one"), json!([" "]), json!([null])] {
        assert!(core
            .request("sessions", json!({"pinnedProjects":invalid}))
            .is_err());
    }
}

#[test]
fn pinned_sessions_follow_filters_and_leave_room_for_every_ordinary_page() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join(".claude/projects/test");
    fs::create_dir_all(&folder).unwrap();
    let now = Utc::now();
    for (id, cwd, age) in [
        ("new", "app", 1),
        ("next", "app", 2),
        ("third", "app", 3),
        ("old", "app", 4),
        ("other", "other", 5),
        ("historic", "app", 45 * 1440),
    ] {
        let at = (now - chrono::Duration::minutes(age)).to_rfc3339();
        let entry = json!({"sessionId":id,"cwd":cwd,"type":"user","uuid":id,"timestamp":at,"message":{"role":"user","content":id}});
        fs::write(folder.join(format!("{id}.jsonl")), format!("{entry}\n")).unwrap();
    }
    let mut core = fixture(dir.path());
    core.request("snapshot", json!({})).unwrap();
    let pins = json!([
        {"source":"claude", "id":"old"},
        {"source":"claude", "id":"old"},
        {"source":"claude", "id":"new"},
        {"source":"codex", "id":"next"},
        {"source":"claude", "id":"other"},
        {"source":"claude", "id":"historic"},
        {"source":"claude", "id":"unknown"}
    ]);
    let get = |core: &mut AgentHudCore, mut extra: Value| {
        extra["scope"] = json!("recent");
        extra["pinnedSessions"] = pins.clone();
        core.request("sessions", extra).unwrap()
    };
    let ids = |page: &Value| {
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let preview = get(&mut core, json!({"projectPreviewLimit":1}));
    assert_eq!(ids(&preview), ["new", "next", "old", "other"]);
    assert_eq!(preview["total"], 5);
    assert_eq!(preview["projectCounts"], json!({"app":4,"other":1}));
    assert_eq!(preview["stateCounts"]["all"], 5);
    assert_eq!(preview["nextOffset"], Value::Null);

    let first = get(&mut core, json!({"limit":1,"projects":["app"]}));
    assert_eq!(ids(&first), ["new", "next", "old"]);
    assert_eq!(first["nextOffset"], 1);
    let last = get(&mut core, json!({"limit":1,"offset":1,"projects":["app"]}));
    assert_eq!(ids(&last), ["third"]);
    assert_eq!(last["nextOffset"], Value::Null);
    assert_eq!(last["days"], first["days"]);
    let only = get(&mut core, json!({"limit":1,"search":"old"}));
    assert_eq!(ids(&only), ["old"]);
    assert_eq!(only["nextOffset"], Value::Null);
    let none = get(
        &mut core,
        json!({"projectPreviewLimit":1,"state":"waiting"}),
    );
    assert!(ids(&none).is_empty());

    for invalid in [
        json!(false),
        json!(["old"]),
        json!([{"source":"claude","id":" "}]),
    ] {
        assert!(core
            .request("sessions", json!({"pinnedSessions":invalid}))
            .is_err());
    }
}
