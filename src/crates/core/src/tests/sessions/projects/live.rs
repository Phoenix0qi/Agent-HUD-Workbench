use super::*;

fn settings(home: &Path) -> Connection {
    let db = Connection::open(home.join(".codex-global-state.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TABLE settings(scope TEXT,key TEXT,value TEXT,PRIMARY KEY(scope,key)) WITHOUT ROWID;",
    )
    .unwrap();
    db
}
fn put(db: &Connection, key: &str, value: Value) {
    db.execute(
        "INSERT OR REPLACE INTO settings VALUES('global',?1,?2)",
        [key, &value.to_string()],
    )
    .unwrap();
}
fn folders(home: &Path) -> Connection {
    let db = Connection::open(home.join("state_5.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TABLE projects(id TEXT,name TEXT);
         CREATE TABLE project_roots(project_id TEXT,path TEXT,position INT);
         CREATE TABLE threads(id TEXT PRIMARY KEY,project_id TEXT,cwd TEXT,archived INT,recency_at_ms INT);
         CREATE INDEX idx_threads_archived_cwd_recency_at_ms ON threads(archived,cwd,recency_at_ms DESC,id DESC);",
    ).unwrap();
    db
}

#[test]
fn current_desktop_folders_only_match_registered_roots_and_leave_explicit_placements_alone() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let logs = home.join("sessions");
    fs::create_dir_all(&logs).unwrap();
    let project_db = settings(&home);
    let db = folders(&home);
    let old = "D:/Before";
    let new = "D:/After";
    let id = |n: usize| format!("41111111-1111-4111-8111-{n:012}");
    put(
        &project_db,
        "local-projects",
        json!({
            "old":{"name":"Before","rootPaths":[old]},
            "new":{"name":"Moved","rootPaths":[new]}
        }),
    );
    put(
        &project_db,
        "thread-project-assignments",
        json!({
            (id(1)):{"projectKind":"local","projectId":"old"},
            (id(5)):{"projectKind":"local","projectId":"new"},
        }),
    );
    put(&project_db, "projectless-thread-ids", json!([id(2)]));
    for n in 0..6 {
        write_rollout(&logs, &id(n), old);
        let cwd = if n == 4 {
            "D:/After/child"
        } else {
            r"\\?\d:\AFTER\"
        };
        db.execute(
            "INSERT INTO threads VALUES(?1,NULL,?2,?3,123)",
            rusqlite::params![id(n), cwd, n == 3],
        )
        .unwrap();
    }
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    let list = |core: &mut AgentHudCore| {
        core.request("sessions", json!({"scope":"all"})).unwrap()["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| (s["id"].as_str().unwrap().to_owned(), s.clone()))
            .collect::<std::collections::HashMap<_, _>>()
    };
    let rows = list(&mut core);
    assert_eq!(rows[&id(0)]["project"], new);
    assert_eq!(rows[&id(0)]["projectLabel"], "Moved");
    assert_eq!(rows[&id(0)]["cwd"], old);
    assert_eq!(rows[&id(1)]["project"], old);
    assert_eq!(rows[&id(2)]["projectless"], true);
    assert_eq!(rows[&id(3)]["project"], old, "archived index record");
    assert_eq!(rows[&id(4)]["project"], old, "no parent-folder inference");
    assert_eq!(rows[&id(5)]["project"], new);
    db.execute_batch("DROP INDEX idx_threads_archived_cwd_recency_at_ms;")
        .unwrap();
    core.refresh_client_projects(Utc::now().timestamp_millis() + 6000);
    let fallback = list(&mut core);
    assert_eq!(fallback[&id(0)]["project"], old);
    assert_eq!(fallback[&id(5)]["project"], new);
}

#[test]
fn projectless_output_hints_require_the_same_thread_and_folder() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let logs = home.join("sessions");
    fs::create_dir_all(&logs).unwrap();
    let db = settings(&home);
    let dir = "D:/Documents/Codex/2026-12-10/task";
    let id = |n: usize| format!("51111111-1111-4111-8111-{n:012}");
    for n in 0..5 {
        write_rollout(&logs, &id(n), if n == 4 { "D:/Workspace" } else { dir });
    }
    put(
        &db,
        "local-projects",
        json!({"work":{"name":"Work","rootPaths":["D:/Workspace"]}}),
    );
    put(
        &db,
        "electron-owner-value:thread-projectless-output-directories:owner",
        json!({
            (id(0)): r"\\?\D:\DOCUMENTS\Codex\2026-12-10\task\outputs",
            (id(1)): "D:/different/outputs",
            (id(3)):format!("{dir}/outputs"),
            (id(4)):"D:/Workspace/outputs"
        }),
    );
    put(
        &db,
        "thread-project-assignments",
        json!({(id(3)):{"projectKind":"local","projectId":"work"}}),
    );
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    let none = core
        .request("sessions", json!({"scope":"all","project":null}))
        .unwrap();
    assert_eq!(none["total"], 1);
    assert_eq!(none["items"][0]["id"], id(0));
    assert_eq!(none["items"][0]["projectless"], true);
    let work = core
        .request(
            "sessions",
            json!({"scope":"all","projects":["D:/Workspace"]}),
        )
        .unwrap();
    assert_eq!(work["total"], 2);
}

#[test]
fn cached_statistics_follow_moves_and_clear_old_project_labels_without_ledger_changes() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let logs = home.join("sessions");
    fs::create_dir_all(&logs).unwrap();
    let now = Utc::now().timestamp_millis();
    let at = crate::iso(now - 3_600_000);
    let id = "61111111-1111-4111-8111-111111111111";
    let text = rollout(
        id,
        at.as_str().unwrap(),
        json!({"cwd":"D:/Before","originator":"Codex Desktop","source":"vscode"}),
        &[
            json!({"timestamp":at,"type":"turn_context","payload":{"model":"gpt-5.5"}}),
            json!({"timestamp":at,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":123,"output_tokens":45}}}}),
        ],
    );
    fs::write(logs.join(format!("rollout-{id}.jsonl")), text).unwrap();
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    let query = json!({"from":crate::iso(now-86_400_000),"to":crate::iso(now),"bucketMinutes":60,"timeZone":"UTC"});
    let top = |core: &mut AgentHudCore| {
        let stats = core.request("statistics", query.clone()).unwrap();
        assert_eq!(stats["totals"]["selectedTokens"], 168);
        let session = &stats["providers"][0]["topSessions"][0]["session"];
        assert_eq!(session["cwd"], "D:/Before");
        assert_eq!(session["id"], id);
        session.clone()
    };
    let initial = top(&mut core);
    let revision = core.statistics.revision;
    // Advance the catalog check independently of ledger and session reads.
    core.refresh_client_projects(now - 6000);
    let db = settings(&home);
    put(
        &db,
        "local-projects",
        json!({"new":{"name":"Research","rootPaths":["D:/After"]}}),
    );
    put(
        &db,
        "thread-project-assignments",
        json!({id:{"projectKind":"local","projectId":"new"}}),
    );
    let moved = top(&mut core);
    assert_eq!(moved["project"], "D:/After");
    assert_eq!(moved["projectLabel"], "Research");
    let list = core.request("sessions", json!({"scope":"all"})).unwrap();
    assert_eq!(list["items"][0]["project"], moved["project"]);
    assert_eq!(moved["navigationTarget"], initial["navigationTarget"]);
    assert_eq!(
        list["items"][0]["navigationTarget"],
        json!({"kind":"codex-thread","id":id})
    );
    core.refresh_client_projects(now - 6000);
    put(&db, "projectless-thread-ids", json!([id]));
    let none = top(&mut core);
    assert_eq!(none["projectless"], true);
    assert!(none["project"].is_null());
    assert!(none["projectLabel"].is_null());
    core.refresh_client_projects(now - 6000);
    db.execute("DELETE FROM settings", []).unwrap();
    let fallback = top(&mut core);
    assert_eq!(fallback["project"], initial["project"]);
    assert!(fallback["projectLabel"].is_null() && fallback["projectless"].is_null());
    assert_eq!(core.statistics.revision, revision);
}

#[test]
fn empty_catalog_rows_survive_window_search_and_refresh_without_becoming_sessions() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join(".codex");
    fs::create_dir_all(home.join("sessions")).unwrap();
    let sql = settings(&home);
    sql.execute_batch("PRAGMA journal_mode=WAL;").unwrap();
    let current = folders(&home);
    current
        .execute_batch(
            "INSERT INTO projects VALUES('service-id','个人助手日报APP');
    INSERT INTO project_roots VALUES('service-id','D:/daily',0),('service-id','D:/alias',1);",
        )
        .unwrap();
    let mut core = fixture(tmp.path());
    let base = json!({"scope":"month","includeProjectCatalog":true,"projectPreviewLimit":1});
    let first = core.request("sessions", base.clone()).unwrap();
    assert_eq!(first["total"], 0);
    assert_eq!(first["projectCatalog"][0]["label"], "个人助手日报APP");
    put(
        &sql,
        "local-projects",
        json!({
          "d":{"name":"个人助手日报APP","rootPaths":["D:/daily","D:/alias"],"createdAt":20},
          "e":{"name":"E盘迁移清理","rootPaths":[r"E:\"],"updatedAt":45}
        }),
    );
    core.refresh_sessions_revision(Utc::now().timestamp_millis() + 1500);
    let snapshot = core.request("snapshot", json!({})).unwrap();
    let after = core.request("sessions", base.clone()).unwrap();
    assert_ne!(first["revision"], after["revision"]);
    assert_eq!(snapshot["sessionsRevision"], after["revision"]);
    assert_eq!(
        after["projectCatalog"],
        json!([
            {"source":"codex","root":r"E:\","label":"E盘迁移清理","updatedAtMs":45},
            {"source":"codex","root":"D:/daily","label":"个人助手日报APP","updatedAtMs":20}
        ])
    );
    for prop in ["total", "days", "projectCounts", "stateCounts", "items"] {
        assert_eq!(first[prop], after[prop], "{prop}");
    }
    let mut ask = |extra: Value| {
        let mut query = base.clone();
        for (k, v) in extra.as_object().unwrap() {
            query[k] = v.clone();
        }
        core.request("sessions", query)
    };
    for x in [
        json!({"state":"running"}),
        json!({"sources":["deepseek"]}),
        json!({"project":null}),
        json!({"project":"X:/Unknown"}),
        json!({"parentId":"abc"}),
        json!({"search":"other"}),
    ] {
        assert_eq!(ask(x).unwrap()["projectCatalog"], json!([]));
    }
    for x in [
        json!({"project":"D:/alias"}),
        json!({"search":"个人助手日报 APP"}),
        json!({"projects":[r"\\?\D:\DAILY"]}),
    ] {
        let page = ask(x).unwrap();
        assert_eq!(page["projectCatalog"].as_array().unwrap().len(), 1);
        assert_eq!(page["projectCatalog"][0]["label"], "个人助手日报APP");
    }
    let item = ask(json!({"scope":"all","project":"e:/","projectCatalogOnly":true})).unwrap();
    assert_eq!(item["projectCatalog"].as_array().unwrap().len(), 1);
    assert_eq!(item["projectCatalog"][0]["root"], r"E:\");
    assert!(ask(json!({"includeProjectCatalog":1})).is_err());
    assert!(ask(json!({"projectCatalogOnly":"true"})).is_err());
    assert!(ask(json!({"includeProjectCatalog":false}))
        .unwrap()
        .get("projectCatalog")
        .is_none());
    put(&sql, "local-projects", json!({}));
    core.refresh_sessions_revision(Utc::now().timestamp_millis() + 1500);
    let removed = core.request("sessions", base).unwrap();
    assert_ne!(after["revision"], removed["revision"]);
    assert_eq!(removed["projectCatalog"].as_array().unwrap().len(), 1);
}

#[test]
fn first_user_message_without_reply_has_a_real_row_and_catalog_does_not_duplicate_it() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join(".codex");
    let logs = home.join("sessions");
    fs::create_dir_all(&logs).unwrap();
    write_rollout(&logs, "61111111-1111-4111-8111-111111111111", r"\\?\E:\");
    write_rollout(&logs, "62222222-2222-4222-8222-222222222222", "D:/old");
    let sql = settings(&home);
    put(
        &sql,
        "local-projects",
        json!({"e":{"name":"E盘迁移清理","rootPaths":[r"E:\"]}}),
    );
    let mut core = fixture(tmp.path());
    core.request("snapshot", json!({})).unwrap();
    let month = core
        .request(
            "sessions",
            json!({"includeProjectCatalog":true,"scope":"month","projectPreviewLimit":2}),
        )
        .unwrap();
    assert_eq!(month["total"], 2);
    assert_eq!(month["projectCounts"][r"E:\"], 1);
    assert_eq!(month["projectCatalog"].as_array().unwrap().len(), 1);
    let actual = month["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["project"] == r"E:\")
        .unwrap();
    assert_eq!(actual["projectLabel"], "E盘迁移清理");
    assert_eq!(actual["tokens"], 0);
    let only = core
        .request(
            "sessions",
            json!({"projectCatalogOnly":true,"includeSessionProjects":true}),
        )
        .unwrap();
    assert_eq!(only["items"], json!([]));
    assert_eq!(only["projectCatalog"].as_array().unwrap().len(), 2);
    assert!(only["projectCatalog"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["root"].as_str().unwrap().replace('\\', "/") == "D:/old"));
}
