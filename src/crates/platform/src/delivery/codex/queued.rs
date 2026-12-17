//! A local Desktop queue is separate from both the transcript and drafts.
//! Read a small projection for one selected thread. Never start a second
//! session, fetch an attachment, or change queue order to inspect it.
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};

pub fn queued_inputs(data: &Path, thread: &str) -> Option<Value> {
    if !super::valid_uuid(thread) {
        return None;
    }
    let db = data.join("queue_1.sqlite");
    if !db.is_file() {
        return None;
    }
    let conn = Connection::open_with_flags(
        &db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    conn.busy_timeout(Duration::from_millis(25)).ok()?;
    let mut fetch = conn
        .prepare(
            "SELECT id, created_at_ms, payload_json FROM queued_items
         WHERE thread_id=?1 AND length(CAST(payload_json AS BLOB))<=262144
         ORDER BY queue_order,created_at_ms,id LIMIT 32",
        )
        .ok()?;
    let mut rows = fetch.query([thread]).ok()?;
    let mut out = vec![];
    let mut available = 512 * 1024;
    while let Some(row) = rows.next().ok()? {
        let (id, at, raw): (String, i64, String) =
            (row.get(0).ok()?, row.get(1).ok()?, row.get(2).ok()?);
        if id.is_empty() || id.len() > 128 || !(1..=253402300799999).contains(&at) {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let entry = &msg["UserInput"];
        let Some(parts) = entry["content"].as_array() else {
            continue;
        };
        let words = parts
            .iter()
            .filter(|part| part["type"] == "text")
            .filter_map(|part| part["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        if words.trim().is_empty() || words.len() > available {
            continue;
        }
        available -= words.len();
        let client = entry["client_id"]
            .as_str()
            .filter(|s| s.starts_with("agent-hud:") && s.len() < 160);
        out.push(json!({"id":id, "queuedAt":at, "text":words, "receipt":client}));
    }
    Some(Value::Array(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "99999999-0000-4000-8000-000000000001";
    const B: &str = "99999999-0000-4000-8000-000000000002";

    #[test]
    fn only_local_selected_user_input_is_visible_in_queue_order() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("queue_1.sqlite");
        assert!(queued_inputs(temp.path(), A).is_none());
        assert!(!file.exists());
        let conn = Connection::open(&file).unwrap();
        conn.execute_batch("CREATE TABLE queued_items(id TEXT PRIMARY KEY,thread_id TEXT,queue_order INTEGER,created_at_ms INTEGER,payload_json TEXT);").unwrap();
        let insert = |id: &str, thread: &str, pos: i32, payload: Value| {
            conn.execute(
                "INSERT INTO queued_items VALUES(?1,?2,?3,2000,?4)",
                rusqlite::params![id, thread, pos, payload.to_string()],
            )
            .unwrap();
        };
        let sample = |client: &str| json!({"UserInput":{"content":[{"type":"text","text":"输入","text_elements":[]},{"type":"localImage","path":"private"}],"client_id":client}});
        insert("2", A, 2, sample("agent-hud:receipt"));
        insert("1", A, 1, sample("internal-id"));
        insert("3", B, 0, sample("other-thread"));
        insert(
            "4",
            A,
            0,
            json!({"ToolOutput":{"content":[{"type":"text","text":"hidden"}]}}),
        );
        insert(
            "5",
            A,
            0,
            json!({"UserInput":{"content":[{"type":"text","text":"x".repeat(270000)}]}}),
        );
        assert!(queued_inputs(temp.path(), "bad").is_none());
        let rows = queued_inputs(temp.path(), A).unwrap();
        assert_eq!(
            rows,
            json!([{"id":"1","text":"输入","queuedAt":2000,"receipt":null},{"id":"2","text":"输入","queuedAt":2000,"receipt":"agent-hud:receipt"}])
        );
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM queued_items", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            5
        );
        conn.execute("DELETE FROM queued_items WHERE thread_id=?1", [A])
            .unwrap();
        assert_eq!(queued_inputs(temp.path(), A), Some(json!([])));
        assert_eq!(
            queued_inputs(temp.path(), B)
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }
}
