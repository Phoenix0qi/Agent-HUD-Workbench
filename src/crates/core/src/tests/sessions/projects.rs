use super::*;
mod live;
mod sidebar;

fn write_rollout(root: &Path, id: &str, cwd: &str) {
    let at = Utc::now().to_rfc3339();
    let text = rollout(
        id,
        &at,
        json!({"cwd":cwd,"originator":"Codex Desktop","source":"vscode"}),
        &[
            json!({"timestamp":at,"type":"event_msg","payload":{"type":"user_message","message":"Question"}}),
        ],
    );
    fs::write(root.join(format!("rollout-{id}.jsonl")), text).unwrap();
}

#[test]
fn project_alias_and_secondary_root_match_without_changing_cwd_or_assigning_siblings() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let folder = home.join("sessions");
    fs::create_dir_all(&folder).unwrap();
    let primary = "D:/Team";
    let one = "11111111-1111-4111-8111-111111111111";
    let two = "22222222-2222-4222-8222-222222222222";
    let three = "33333333-3333-4333-8333-333333333333";
    let four = "44444444-4444-4444-8444-444444444444";
    write_rollout(&folder, one, "D:/Elsewhere");
    write_rollout(&folder, two, r"\\?\D:\Linked\");
    write_rollout(&folder, three, "D:/Team/other");
    write_rollout(&folder, four, "D:/Temp/dated");
    let state = home.join(".codex-global-state.json");
    let mut data = json!({
        "local-projects":{"the-id":{"name":"Atlas workspace","rootPaths":[primary,"d:/linked"]}},
        "thread-project-assignments":{one:{"projectKind":"local","projectId":"the-id"},three:{"projectKind":"local","projectId":"the-id"}},
        "thread-project-membership-host-ids":{three:"remote"},
        "projectless-thread-ids":[four]
    });
    fs::write(&state, data.to_string()).unwrap();
    let mut core = fixture(temp.path());
    let snapshot = core.request("snapshot", json!({})).unwrap();
    let find = |value: &Value, id: &str| {
        value
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == id)
            .unwrap()
            .clone()
    };
    assert_eq!(
        find(&snapshot["sessions"], one)["projectLabel"],
        "Atlas workspace"
    );
    let list = core
        .request(
            "sessions",
            json!({"scope":"all","search":"atlas WORKSPACE"}),
        )
        .unwrap();
    assert_eq!(list["total"], 2);
    assert_eq!(list["projectLabels"][primary], "Atlas workspace");
    assert_eq!(find(&list["items"], one)["cwd"], "D:/Elsewhere");
    assert_eq!(find(&list["items"], two)["project"], primary);
    let by_alias = core
        .request("sessions", json!({"scope":"all","projects":["D:/LINKED/"]}))
        .unwrap();
    assert_eq!(by_alias["total"], 2);
    let detail = core
        .request("session_detail", json!({"source":"codex","id":one}))
        .unwrap();
    assert_eq!(detail["session"]["project"], primary);
    assert_eq!(detail["session"]["cwd"], "D:/Elsewhere");
    let none = core
        .request("sessions", json!({"scope":"all","project":null}))
        .unwrap();
    assert_eq!(none["total"], 1);
    assert_eq!(none["items"][0]["id"], four);
    assert_eq!(none["items"][0]["projectless"], true);
    assert_eq!(none["items"][0]["cwd"], "D:/Temp/dated");
    let now = Utc::now().timestamp_millis();
    fs::write(&state, "{").unwrap();
    core.refresh_sessions_revision(now + 6000);
    assert_eq!(core.sessions_revision, list["revision"].as_u64().unwrap());
    data["local-projects"]["the-id"]["name"] = json!("Renamed");
    fs::write(&state, data.to_string()).unwrap();
    core.refresh_sessions_revision(now + 12000);
    let renamed = core
        .request("sessions", json!({"scope":"all","search":"renamed"}))
        .unwrap();
    assert_ne!(renamed["revision"], list["revision"]);
    assert_eq!(renamed["total"], 2);
}

#[test]
fn codex_sql_project_ids_work_without_legacy_json_and_hide_with_client() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let folder = home.join("sessions");
    fs::create_dir_all(&folder).unwrap();
    let id = "11111111-1111-4111-8111-111111111111";
    write_rollout(&folder, id, "/outside");
    let db = Connection::open(home.join("state_5.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TABLE projects(id TEXT,name TEXT); INSERT INTO projects VALUES('id','SQL name');
                       CREATE TABLE project_roots(project_id TEXT,path TEXT,position INT);
                       INSERT INTO project_roots VALUES('id','/second',2),('id','/first',1);
                       CREATE TABLE threads(id TEXT,project_id TEXT);",
    )
    .unwrap();
    db.execute("INSERT INTO threads VALUES(?1,'id')", [id])
        .unwrap();
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    let query = json!({"scope":"all","search":"SQL name"});
    let all = core.request("sessions", query.clone()).unwrap();
    assert_eq!(all["items"][0]["project"], "/first");
    core.request(
        "set_provider",
        json!({"id":"codex-desktop","enabled":false}),
    )
    .unwrap();
    let disabled = core.request("sessions", query).unwrap();
    assert_eq!(disabled["total"], 0);
    assert_eq!(disabled["projectLabels"], json!({}));
}

#[test]
fn dsh_sidebar_assignment_uses_native_id_and_keeps_archived_threads_out_of_lists() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".dsh");
    let folder = home.join("sessions");
    fs::create_dir_all(home.join("storages")).unwrap();
    let index = json!({"global":{"workspaceIds":["alpha"],"archivedSessionIds":["session-bbbb"]},
        "tables":{"workspaces":{"alpha":{"path":"/root","title":"DS projects","sessionIds":["session-aaaa","session-bbbb"]}}}});
    fs::write(home.join("storages/workspace.json"), index.to_string()).unwrap();
    for id in ["session-aaaa", "session-bbbb"] {
        let path = folder.join("--w--").join(id);
        fs::create_dir_all(&path).unwrap();
        let at = Utc::now().timestamp_millis() - 60_000;
        let text=[
            json!({"type":"session","version":4,"id":id,"createdAt":at,"cwd":"/outside","isSeeded":false,"delegationDepth":0}),
            json!({"type":"user/message","seq":1,"time":at+1000,"data":{"content":[{"type":"text","text":"Question"}],"role":"user","source":{"kind":"user"}}})
        ].iter().map(|value|format!("{value}\n")).collect::<String>();
        fs::write(
            path.join("session.v4.jsonl.zstd"),
            zstd::stream::encode_all(text.as_bytes(), 3).unwrap(),
        )
        .unwrap();
    }
    let mut core = fixture(temp.path());
    core.provider_roots.push((folder, "deepseek"));
    let snapshot = core.request("snapshot", json!({})).unwrap();
    assert_eq!(snapshot["sessions"].as_array().unwrap().len(), 1);
    let list = core
        .request(
            "sessions",
            json!({"scope":"all","source":"deepseek","project":"/root","search":"DS projects"}),
        )
        .unwrap();
    assert_eq!(list["total"], 1);
    assert_eq!(list["items"][0]["id"], "deepseek:session-aaaa");
    assert_eq!(list["items"][0]["cwd"], "/outside");
    assert_eq!(list["items"][0]["project"], "/root");
}

#[test]
fn current_codex_settings_follow_moves_without_touching_logs_or_reassigning_siblings() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let folder = home.join("sessions");
    fs::create_dir_all(&folder).unwrap();
    let a = "11111111-1111-4111-8111-111111111111";
    let b = "22222222-2222-4222-8222-222222222222";
    let c = "33333333-3333-4333-8333-333333333333";
    let old = "D:/Shared";
    let new = "D:/Shared/Workbench";
    for id in [a, b, c] {
        write_rollout(&folder, id, old);
    }
    fs::write(
        home.join(".codex-global-state.json"),
        json!({
            "local-projects":{"old":{"name":"Legacy","rootPaths":[old]}},
            "thread-project-assignments":{a:{"projectKind":"local","projectId":"old"}}
        })
        .to_string(),
    )
    .unwrap();
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    let now = Utc::now().timestamp_millis();
    let query = json!({"scope":"all","project":new});
    let before = core.request("sessions", query.clone()).unwrap();
    assert_eq!(before["total"], 0);
    let db = Connection::open(home.join(".codex-global-state.sqlite")).unwrap();
    db.execute_batch("CREATE TABLE settings(scope TEXT,key TEXT,value TEXT,PRIMARY KEY(scope,key)) WITHOUT ROWID;").unwrap();
    let put = |k: &str, x: Value| {
        db.execute(
            "INSERT OR REPLACE INTO settings VALUES('global',?1,?2)",
            [k, &x.to_string()],
        )
        .unwrap();
    };
    let moved = json!({a:{"projectKind":"local","projectId":"next"}});
    put(
        "local-projects",
        json!({"next":{"name":"Studio","rootPaths":[new,r"\\?\d:\SHARED\"]},"old":{"name":"Shared","rootPaths":[old]}}),
    );
    put("thread-project-assignments", moved.clone());
    put("thread-project-membership-host-ids", json!({a:"local"}));
    put("projectless-thread-ids", json!([c]));
    db.execute_batch("INSERT INTO settings VALUES('other','local-projects','broken'),('global','other','broken');").unwrap();
    core.refresh_sessions_revision(now + 6000);
    let list = core.request("sessions", query.clone()).unwrap();
    assert_ne!(list["revision"], before["revision"]);
    assert_eq!(list["total"], 1);
    assert_eq!(list["items"][0]["id"], a);
    assert_eq!(list["items"][0]["projectLabel"], "Studio");
    let siblings = core
        .request("sessions", json!({"scope":"all","project":old}))
        .unwrap();
    assert_eq!(siblings["total"], 1);
    assert_eq!(siblings["items"][0]["id"], b);
    assert_eq!(siblings["items"][0]["projectLabel"], "Shared");
    assert_eq!(
        core.request("sessions", json!({"scope":"all","project":null}))
            .unwrap()["items"][0]["id"],
        c
    );
    let detail = core
        .request("session_detail", json!({"source":"codex","id":a}))
        .unwrap();
    assert_eq!(detail["session"]["project"], new);
    assert_eq!(detail["session"]["cwd"], old);
    let snapshot = core.request("snapshot", json!({})).unwrap();
    assert!(snapshot["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["id"] == a && r["project"] == new));
    db.execute_batch(
        "BEGIN EXCLUSIVE; UPDATE settings SET value='{' WHERE key='thread-project-assignments';",
    )
    .unwrap();
    core.refresh_sessions_revision(now + 12000);
    assert_eq!(core.request("sessions", query.clone()).unwrap()["total"], 1);
    db.execute_batch("COMMIT;").unwrap();
    core.refresh_sessions_revision(now + 18000);
    assert_eq!(core.request("sessions", query.clone()).unwrap()["total"], 1);
    db.execute_batch("PRAGMA journal_mode=WAL;").unwrap();
    put("thread-project-assignments", json!({}));
    core.refresh_sessions_revision(now + 24000);
    assert_eq!(core.request("sessions", query.clone()).unwrap()["total"], 0);
    put("thread-project-assignments", moved);
    core.refresh_sessions_revision(now + 30000);
    assert_eq!(core.request("sessions", query).unwrap()["total"], 1);
}

#[test]
fn harness_seed_is_not_a_conversation_until_it_has_content() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".dsh");
    let folder = home.join("sessions");
    fs::create_dir_all(home.join("storages")).unwrap();
    let builtin = "C:/Apps/DeepSeek-Harness/default-workspace";
    let real = "E:/Projects/default-workspace";
    let index = json!({"global":{"workspaceIds":["scratch","real"]},
        "tables":{"workspaces":{
            "scratch":{"path":builtin,"title":"default-workspace","sessionIds":["empty","named","active","fresh","used"]},
            "real":{"path":real,"title":"default-workspace","sessionIds":["other"]}}}});
    fs::write(home.join("storages/workspace.json"), index.to_string()).unwrap();
    let write = |id: &str, extra: Option<&str>| {
        let path = folder.join("--w--").join(id);
        fs::create_dir_all(&path).unwrap();
        let at = Utc::now().timestamp_millis() - if id == "fresh" { 10_000 } else { 600_000 };
        let mut rows = vec![
            json!({"type":"session","version":4,"id":id,"createdAt":at,"cwd":if id=="other"{real}else{builtin},"isSeeded":false,"delegationDepth":0}),
            json!({"type":"permission/preset","seq":1,"time":at+1,"data":{"preset":"default"}}),
            json!({"type":"sandbox/mode","seq":2,"time":at+2,"data":{"mode":"default"}}),
            json!({"type":"approval/policy","seq":3,"time":at+3,"data":{"policy":"default"}}),
            json!({"type":"session/end-seed","seq":4,"time":at+4,"data":{}}),
        ];
        if let Some(kind) = extra {
            let data = match kind {
                "session/title" => json!({"title":"Named conversation"}),
                "turn/start" => json!({"turn":1}),
                _ => {
                    json!({"content":[{"type":"text","text":"Question"}],"role":"user","source":{"kind":"user"}})
                }
            };
            rows.push(json!({"type":kind,"seq":5,"time":at+5,"data":data}));
        }
        let text = rows
            .iter()
            .map(|row| format!("{row}\n"))
            .collect::<String>();
        fs::write(
            path.join("session.v4.jsonl.zstd"),
            zstd::stream::encode_all(text.as_bytes(), 3).unwrap(),
        )
        .unwrap();
    };
    for (id, extra) in [
        ("empty", None),
        ("other", None),
        ("named", Some("session/title")),
        ("active", Some("turn/start")),
        ("fresh", None),
        ("used", Some("user/message")),
    ] {
        write(id, extra);
    }
    let mut core = fixture(temp.path());
    core.provider_roots.push((folder.clone(), "deepseek"));
    let query = json!({"scope":"all","source":"deepseek"});
    for _ in 0..4 {
        core.request("snapshot", json!({})).unwrap();
    }
    let list = core.request("sessions", query.clone()).unwrap();
    let has = |page: &Value, id: &str| {
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == format!("deepseek:{id}"))
    };
    assert!(!has(&list, "empty"));
    for id in ["fresh", "other", "active", "named", "used"] {
        assert!(has(&list, id), "missing {id}");
    }
    assert_eq!(list["stateCounts"]["all"], 5);
    assert_eq!(list["projectCounts"]["unassigned"], 4);
    write("empty", Some("user/message"));
    for _ in 0..4 {
        core.request("snapshot", json!({})).unwrap();
    }
    let restored = core.request("sessions", query).unwrap();
    assert!(has(&restored, "empty"));
    assert_eq!(restored["stateCounts"]["all"], 6);
    assert_eq!(restored["projectCounts"]["unassigned"], 5);
}
