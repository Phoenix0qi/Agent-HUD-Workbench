// Adapted for Agent HUD Workbench +54 from jazzenchen/agent-hud-open 6dea70b6 (Apache-2.0).
use super::*;
use rusqlite::params;

const THREAD: &str = "019b2c1e-0000-7000-8000-000000000001";
const EARLIER: &str = "019b2c1e-1000-7000-8000-000000000001";
const TURN: &str = "019b2c1e-2000-7000-8000-000000000002";
const LATER: &str = "019b2c1e-3000-7000-8000-000000000003";

#[test]
fn desktop_unread_requires_a_unique_local_identity_and_complete_uuid_set() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join(".codex-global-state.sqlite");
    let read = || desktop_unread(dir.path());
    assert_eq!(read(), None);
    assert!(!file.exists());
    let db = Connection::open(&file).unwrap();
    db.execute_batch(
        "CREATE TABLE settings(scope TEXT,key TEXT,value TEXT);
        INSERT INTO settings VALUES('private','electron-thread-read-state-v1','{}');
        INSERT INTO settings VALUES('global','other','{}');",
    )
    .unwrap();
    assert_eq!(read(), None);
    let key = format!("local:{}", "a".repeat(64));
    let second = format!("local:{}", "b".repeat(64));
    let put = |value: &str| {
        db.execute("INSERT OR REPLACE INTO settings(rowid,scope,key,value) VALUES(3,'global','electron-thread-read-state-v1',?1)", [value]).unwrap();
    };
    put("broken");
    assert_eq!(read(), None);
    let set = |owners: serde_json::Value| {
        put(&json!({"version":1, "unreadByIdentity":owners}).to_string());
    };
    for owners in [
        json!({}),
        json!({"first":{"ssh:remote":[THREAD]}}),
        json!({"first":{(key.clone()):[THREAD]},"second":{(key.clone()):[]}}),
        json!({"first":{(key.clone()):[THREAD],(second.clone()):[]}}),
        json!({"first":{"local:bad":[THREAD]}}),
        json!({"first":{(key.clone()):[THREAD,null]}}),
        json!({"first":{(key.clone()):["broken"]}}),
    ] {
        set(owners);
        assert_eq!(read(), None);
    }
    set(json!({"first":{(key.clone()):[], "ssh:remote":[THREAD]}}));
    assert_eq!(read(), Some(HashSet::new()));
    set(json!({"first":{(key):[THREAD,THREAD], "remote:other":[LATER]}}));
    assert_eq!(read(), Some(HashSet::from([THREAD.to_owned()])));
    db.execute_batch("INSERT INTO settings SELECT * FROM settings WHERE rowid=3;")
        .unwrap();
    assert_eq!(read(), None);
}

/// A Codex home whose database has the receipts table, with one row.
fn home_with(first_unread: Option<&str>, last_published: Option<&str>) -> tempfile::TempDir {
    let home = tempfile::tempdir().unwrap();
    let db = Connection::open(home.path().join("state_5.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TABLE thread_read_receipts (thread_id TEXT PRIMARY KEY NOT NULL, \
         first_unread_turn TEXT, revision TEXT NOT NULL, last_published_turn TEXT)",
    )
    .unwrap();
    db.execute(
        "INSERT INTO thread_read_receipts VALUES (?1, ?2, '1', ?3)",
        params![THREAD, first_unread, last_published],
    )
    .unwrap();
    home
}

fn seen(first_unread: Option<&str>, last_published: Option<&str>, turn: &str) -> Option<bool> {
    let home = home_with(first_unread, last_published);
    let receipts = read(home.path(), &[THREAD]).unwrap();
    receipts.get(THREAD)?.seen(turn)
}

#[test]
fn a_thread_opened_since_its_turn_finished_was_seen() {
    assert_eq!(seen(None, Some(TURN), TURN), Some(true));
}

#[test]
fn a_reply_is_seen_when_the_first_unread_turn_came_after_it() {
    assert_eq!(seen(Some(LATER), Some(LATER), TURN), Some(true));
}

#[test]
fn a_reply_is_not_seen_while_its_own_turn_is_the_first_unread() {
    assert_eq!(seen(Some(TURN), Some(TURN), TURN), Some(false));
    assert_eq!(seen(Some(EARLIER), Some(TURN), TURN), Some(false));
    // The ids are compared as Codex writes them, whatever their case.
    let upper = TURN.to_ascii_uppercase();
    assert_eq!(seen(Some(&upper), Some(&upper), TURN), Some(false));
}

#[test]
fn a_thread_marked_unread_from_its_start_was_not_seen() {
    assert_eq!(seen(Some(""), Some(TURN), TURN), Some(false));
}

#[test]
fn a_receipt_that_has_not_recorded_the_turn_yet_says_nothing() {
    // The log has the turn ended before Codex wrote the receipt.
    assert_eq!(seen(None, Some(EARLIER), TURN), None);
    assert_eq!(seen(None, None, TURN), None);
    // A turn that is no id of Codex's.
    assert_eq!(seen(None, Some(TURN), "completed-1797389617860"), None);
}

#[test]
fn a_thread_without_a_receipt_is_left_out() {
    let home = home_with(None, Some(TURN));
    let other = "019b2c1e-0000-7000-8000-000000000009";
    let receipts = read(home.path(), &[other]).unwrap();
    assert!(receipts.is_empty());
}

#[test]
fn a_codex_without_receipts_says_nothing() {
    let home = tempfile::tempdir().unwrap();
    // No database at all.
    assert_eq!(read(home.path(), &[THREAD]), Some(HashMap::new()));
    // A database from before the table.
    let db = Connection::open(home.path().join("state_5.sqlite")).unwrap();
    db.execute_batch("CREATE TABLE threads (id TEXT PRIMARY KEY)")
        .unwrap();
    drop(db);
    assert_eq!(read(home.path(), &[THREAD]), Some(HashMap::new()));
}
