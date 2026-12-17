use super::*;

fn id(n: usize) -> String {
    format!("81111111-1111-4111-8111-{n:012}")
}

fn scenario(home: &Path) -> (Connection, Connection) {
    let home = home.join(".codex");
    let logs = home.join("sessions");
    fs::create_dir_all(&logs).unwrap();
    let db = Connection::open(home.join("state_5.sqlite")).unwrap();
    db.execute_batch("CREATE TABLE threads(id TEXT PRIMARY KEY,cwd TEXT,archived INT,created_at_ms INT,first_user_message TEXT,title TEXT,tokens_used INT,thread_source TEXT,originator TEXT);
        CREATE TABLE projects(id TEXT,name TEXT);CREATE TABLE project_roots(project_id TEXT,path TEXT,position INT);
        INSERT INTO projects VALUES('one','Studio'); INSERT INTO project_roots VALUES('one','D:/Studio',0);").unwrap();
    let h = Connection::open(home.join("thread_history_1.sqlite")).unwrap();
    h.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT,started_at INT,completed_at INT,rollout_ordinal INT);
        CREATE UNIQUE INDEX idx_thread_turns_page ON thread_turns(thread_id,rollout_ordinal)").unwrap();
    let old = Utc::now() - chrono::Duration::hours(5);
    for n in 0..8 {
        let cwd = if n == 0 {
            "D:/Studio".to_string()
        } else {
            format!("D:/new-chat/temp-{n}")
        };
        db.execute(
            "INSERT INTO threads VALUES(?1,?2,?3,?4,?5,'',0,'user','Codex Desktop')",
            rusqlite::params![
                id(n),
                cwd,
                n == 5,
                old.timestamp_millis(),
                if n == 6 { "" } else { "Message" }
            ],
        )
        .unwrap();
        let time = old.to_rfc3339();
        let mut messages = vec![];
        if n != 6 {
            messages.push(json!({"type":"event_msg","timestamp":time,"payload":{"type":"user_message","message":"Message"}}));
            messages.push(json!({"type":"event_msg","timestamp":time,"payload":{"type":"task_started","turn_id":"latest"}}));
            if n == 7 {
                messages.push(json!({"type":"event_msg","timestamp":time,"payload":{"type":"task_complete","turn_id":"latest"}}));
            }
            h.execute(
                "INSERT INTO thread_turns VALUES(?1,'first','completed',?2,?2,1)",
                rusqlite::params![id(n), old.timestamp() - 60],
            )
            .unwrap();
            h.execute(
                "INSERT INTO thread_turns VALUES(?1,'latest',?2,?3,?4,7)",
                rusqlite::params![
                    id(n),
                    if n == 4 { "completed" } else { "inProgress" },
                    old.timestamp(),
                    (n == 4).then_some(old.timestamp() + 1)
                ],
            )
            .unwrap();
        }
        let data = rollout(
            &id(n),
            &time,
            json!({"cwd":cwd,"source":"vscode","originator":"Codex Desktop"}),
            &messages,
        );
        fs::write(logs.join(format!("rollout-{}.jsonl", id(n))), data).unwrap();
    }
    (db, h)
}

#[test]
fn sleeping_desktop_turns_keep_their_real_state_and_registered_projects() {
    let dir = tempfile::tempdir().unwrap();
    let (_db, history) = scenario(dir.path());
    let mut core = fixture(dir.path());
    let snapshot = core.request("snapshot", json!({})).unwrap();
    let list = core
        .request(
            "sessions",
            json!({"scope":"month","includeProjectCatalog":true,"unreadSessions":[]}),
        )
        .unwrap();
    assert_eq!(list["total"], 6);
    assert_eq!(list["stateCounts"]["running"], 4);
    assert_eq!(list["projectCounts"]["unassigned"], 5);
    assert_eq!(list["projectCounts"]["D:/Studio"], 1);
    assert_eq!(list["projectCatalog"].as_array().unwrap().len(), 1);
    assert_eq!(
        snapshot["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| v["state"] == "running")
            .count(),
        4
    );
    let filtered = core
        .request("sessions", json!({"state":"running","scope":"all"}))
        .unwrap();
    assert_eq!(filtered["total"], 4);
    for row in filtered["items"].as_array().unwrap() {
        let detail = core
            .request(
                "session_detail",
                json!({"source":"codex","id":row["id"],"headOnly":true}),
            )
            .unwrap();
        assert_eq!(detail["session"]["state"], "running");
        assert_eq!(detail["session"]["stateOrigin"], "codexTurn");
    }
    history.execute("UPDATE thread_turns SET status='interrupted',completed_at=?1 WHERE thread_id=?2 AND turn_id='latest'",
        rusqlite::params![Utc::now().timestamp(),id(1)]).unwrap();
    core.refresh_sessions_revision(Utc::now().timestamp_millis() + 5000);
    let after = core.request("sessions", json!({"scope":"month"})).unwrap();
    assert_ne!(after["revision"], list["revision"]);
    assert_eq!(after["stateCounts"]["running"], 3);
    let detail = core
        .request("session_detail", json!({"source":"codex","id":id(1)}))
        .unwrap();
    assert_eq!(detail["session"]["state"], "idle");
    assert_eq!(detail["session"]["liveFacts"]["outcome"], "interrupted");
}

#[test]
fn old_or_absent_history_does_not_claim_an_unfinished_turn() {
    let dir = tempfile::tempdir().unwrap();
    let (_db, history) = scenario(dir.path());
    history.execute_batch("DROP TABLE thread_turns").unwrap();
    let mut core = fixture(dir.path());
    core.request("snapshot", json!({})).unwrap();
    let list = core.request("sessions", json!({"scope":"all"})).unwrap();
    assert_eq!(list["stateCounts"]["running"], 0);
    assert_eq!(list["total"], 7);
    assert!(list["items"]
        .as_array()
        .unwrap()
        .iter()
        .all(|s| s["stateOrigin"].is_null()));
}

#[test]
fn desktop_history_survives_a_busy_catalog_and_tracks_archive_and_restore() {
    let dir = tempfile::tempdir().unwrap();
    let (db, history) = scenario(dir.path());
    let mut core = fixture(dir.path());
    let now = Utc::now().timestamp_millis();
    let count = |core: &mut AgentHudCore| {
        let rows = core.request("sessions", json!({"scope":"all"})).unwrap();
        (
            rows["total"].as_u64().unwrap(),
            rows["stateCounts"]["running"].as_u64().unwrap(),
        )
    };
    core.request("snapshot", json!({})).unwrap();
    assert_eq!(count(&mut core), (6, 4));
    db.execute_batch("BEGIN EXCLUSIVE").unwrap();
    db.execute("UPDATE threads SET archived=1 WHERE id=?1", [id(2)])
        .unwrap();
    core.refresh_sessions_revision(now + 5_000);
    assert_eq!(count(&mut core), (6, 4));
    db.execute_batch("COMMIT").unwrap();
    core.refresh_sessions_revision(now + 10_000);
    assert_eq!(count(&mut core), (5, 3));
    db.execute("UPDATE threads SET archived=0 WHERE id=?1", [id(2)])
        .unwrap();
    core.refresh_sessions_revision(now + 15_000);
    assert_eq!(count(&mut core), (6, 4));
    history.execute("UPDATE thread_turns SET status='failed',completed_at=?1 WHERE thread_id=?2 AND turn_id='latest'",
        rusqlite::params![Utc::now().timestamp_millis(),id(2)]).unwrap();
    core.refresh_sessions_revision(now + 20_000);
    assert_eq!(count(&mut core), (6, 3));
    let detail = core
        .request("session_detail", json!({"source":"codex","id":id(2)}))
        .unwrap();
    assert_eq!(detail["session"]["liveFacts"]["outcome"], "failed");
}

#[test]
fn newer_log_and_other_clients_are_never_reclassified_by_a_stale_turn() {
    let dir = tempfile::tempdir().unwrap();
    let (db, history) = scenario(dir.path());
    db.execute(
        "UPDATE threads SET originator='codex_cli_rs' WHERE id=?1",
        [id(1)],
    )
    .unwrap();
    history
        .execute(
            "UPDATE thread_turns SET status='futureStatus' WHERE thread_id=?1 AND turn_id='latest'",
            [id(2)],
        )
        .unwrap();
    history.execute("UPDATE thread_turns SET status='completed',completed_at=started_at-10 WHERE thread_id=?1 AND turn_id='latest'",[id(3)]).unwrap();
    history.execute("UPDATE thread_turns SET turn_id='old',started_at=started_at-100 WHERE thread_id=?1 AND turn_id='latest'",[id(0)]).unwrap();
    let mut core = fixture(dir.path());
    let snapshot = core.request("snapshot", json!({})).unwrap();
    let list = core.request("sessions", json!({"scope":"all"})).unwrap();
    assert_eq!(list["stateCounts"]["running"], 0);
    assert!(snapshot["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|s| s["state"] != "running"));
    for n in [0, 1, 2, 3, 7] {
        let detail = core
            .request("session_detail", json!({"source":"codex","id":id(n)}))
            .unwrap();
        assert_eq!(detail["session"]["state"], "idle");
        assert!(detail["session"]["stateOrigin"].is_null());
    }
}

#[test]
fn newer_desktop_turn_can_reopen_a_finished_log_without_old_outcome() {
    let dir = tempfile::tempdir().unwrap();
    let (_db, history) = scenario(dir.path());
    let now = Utc::now().timestamp_millis();
    history
        .execute(
            "INSERT INTO thread_turns VALUES(?1,'next','inProgress',?2,NULL,8)",
            rusqlite::params![id(7), now - 3_000],
        )
        .unwrap();
    let mut core = fixture(dir.path());
    core.request("snapshot", json!({})).unwrap();
    let running = core
        .request("sessions", json!({"state":"running","scope":"all"}))
        .unwrap();
    assert_eq!(running["total"], 5);
    let detail = core
        .request("session_detail", json!({"source":"codex","id":id(7)}))
        .unwrap();
    let row = &detail["session"];
    assert_eq!(row["state"], "running");
    assert_eq!(row["liveFacts"]["turnId"], "next");
    assert!(row["liveFacts"]["endedAt"].is_null());
    assert!(row["liveFacts"]["outcome"].is_null());
}
