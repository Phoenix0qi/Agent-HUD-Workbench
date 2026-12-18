use super::*;

fn row(items: &Value, id: &str) -> Value {
    items
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == id)
        .unwrap()
        .clone()
}

#[test]
fn desktop_unread_follows_the_sidebar_across_snapshot_and_full_list_without_receipts() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join(".codex");
    let logs = home.join("sessions");
    fs::create_dir_all(&logs).unwrap();
    let id = |n: usize| format!("91111111-1111-4111-8111-{n:012}");
    for n in 0..5 {
        let at = (Utc::now() - chrono::Duration::hours(if n == 1 { 72 } else { 1 })).to_rfc3339();
        let source = match n {
            2 => json!({"subagent":{"thread_spawn":{"parent_thread_id":id(0)}}}),
            3 => json!("cli"),
            _ => json!("vscode"),
        };
        let text = rollout(
            &id(n),
            &at,
            json!({"cwd":"D:/Desk","originator":"Codex Desktop","source":source}),
            &[
                json!({"timestamp":at,"type":"event_msg","payload":{"type":"user_message","message":"Test"}}),
            ],
        );
        fs::write(logs.join(format!("rollout-{}.jsonl", id(n))), text).unwrap();
    }
    let db = Connection::open(home.join(".codex-global-state.sqlite")).unwrap();
    db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE settings(scope TEXT,key TEXT,value TEXT,PRIMARY KEY(scope,key)) WITHOUT ROWID;").unwrap();
    let put = |ids: Value| {
        let key = format!("local:{}", "a".repeat(64));
        let data =
            json!({"version":1,"unreadByIdentity":{"identity":{(key):ids,"remote:x":[id(4)]}}});
        db.execute(
            "INSERT OR REPLACE INTO settings VALUES('global','electron-thread-read-state-v1',?1)",
            [data.to_string()],
        )
        .unwrap();
    };
    put(json!([id(0), id(1), id(2), id(3), id(9)]));
    let mut core = fixture(temp.path());
    let first = core.request("snapshot", json!({})).unwrap();
    let list = |core: &mut AgentHudCore| {
        core.request("sessions", json!({"scope":"all","rootsOnly":false}))
            .unwrap()
    };
    let page = list(&mut core);
    assert_eq!(first["codexDesktopIds"], json!([id(0), id(1), id(4)]));
    assert_eq!(first["codexDesktopUnreadIds"], json!([id(0), id(1)]));
    assert_eq!(row(&first["sessions"], &id(0))["codexDesktopUnread"], true);
    assert_eq!(row(&first["sessions"], &id(4))["codexDesktopUnread"], false);
    assert!(!first["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["id"] == id(1)));
    assert_eq!(row(&page["items"], &id(1))["codexDesktopUnread"], true);
    for n in [2, 3] {
        assert!(row(&page["items"], &id(n))
            .get("codexDesktopUnread")
            .is_none());
    }
    assert!(!home.join("state_5.sqlite").exists());
    put(json!([]));
    let later = Utc::now().timestamp_millis() + 5000;
    assert!(core.refresh_desktop_unread(later));
    let second = core
        .request("request_snapshot", json!({"changesOnly":true}))
        .unwrap();
    assert_eq!(second["codexDesktopUnreadIds"], json!([]));
    assert_eq!(second["codexDesktopIds"], first["codexDesktopIds"]);
    assert_ne!(first["sessionsRevision"], second["sessionsRevision"]);
    let page = list(&mut core);
    assert_eq!(second["sessionsRevision"], page["revision"]);
    assert_eq!(row(&page["items"], &id(1))["codexDesktopUnread"], false);
    assert!(row(&page["items"], &id(1)).get("codexReadState").is_none());

    // A subsequent page must read native revisions even for an old thread
    // outside the snapshot, and must not attach them to CLI or child rows.
    let native = Connection::open(home.join("state_5.sqlite")).unwrap();
    native.execute_batch("CREATE TABLE thread_read_receipts(thread_id TEXT PRIMARY KEY, revision TEXT, first_unread_turn TEXT, last_published_turn TEXT)").unwrap();
    for n in 0..4 {
        native
            .execute(
                "INSERT INTO thread_read_receipts VALUES(?1,?2,?3,NULL)",
                rusqlite::params![id(n), format!("rev-{n}"), (n == 1).then_some("")],
            )
            .unwrap();
    }
    let page = list(&mut core);
    for n in 0..2 {
        assert_eq!(
            row(&page["items"], &id(n))["codexReadState"],
            json!({"revision":format!("rev-{n}"),"unread":n==1})
        );
    }
    for n in 2..5 {
        assert!(row(&page["items"], &id(n)).get("codexReadState").is_none());
    }
    db.execute_batch("UPDATE settings SET value='broken';")
        .unwrap();
    assert!(core.refresh_desktop_unread(later + 5000));
    let unknown = core
        .request("request_snapshot", json!({"changesOnly":true}))
        .unwrap();
    assert!(unknown.get("codexDesktopUnreadIds").is_none());
    assert!(unknown.get("codexDesktopIds").is_none());
    assert!(row(&unknown["sessions"], &id(0))
        .get("codexDesktopUnread")
        .is_none());
    assert!(row(&list(&mut core)["items"], &id(0))
        .get("codexDesktopUnread")
        .is_none());
}
