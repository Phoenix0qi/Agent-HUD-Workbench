//! Explicit thread marks go through Codex's own compare-and-set operation.
//! Reading the thread metadata does not resume it or open its window.
use super::{process, valid_uuid, Duration, Failure, Result, StartConfig};
use serde_json::{json, Value};
use std::path::Path;

impl StartConfig {
    pub fn set_codex_read_state(
        &self,
        id: &str,
        read: bool,
        expected: Option<&str>,
    ) -> Result<Value> {
        if !valid_uuid(id) || !self.codex_data.is_absolute() {
            return Err(Failure::InvalidInput("Codex thread".into()));
        }
        let route = self
            .codex_queue()
            .ok_or_else(|| Failure::Unavailable("Codex".into()))?;
        let mut server = process::StdioServer::open(
            &route.executable,
            &self.codex_data,
            &route.environment,
            Duration::from_secs(5),
        )?;
        let result = server
            .request(
                "thread/read",
                json!({"threadId": id, "includeTurns": false}),
            )
            .and_then(|thread| {
                reconcile(id, read, expected, &thread, &self.codex_data, |params| {
                    server.mutation("thread/readState/update", params)
                })
            });
        server.finish();
        result
    }
}

fn desktop_shows_read(home: &Path, id: &str, thread: &Value) -> bool {
    let Some(source) = thread["source"].as_str() else {
        return false;
    };
    let client = agent_hud_agents::naming::clients::codex_client(
        Some(source),
        thread["originator"].as_str(),
    );
    if !home.is_absolute()
        || !valid_uuid(id)
        || client.as_deref() != Some("Desktop")
        || !thread["parentThreadId"].is_null()
        || !thread["attachedToThreadId"].is_null()
        || (!thread["threadSource"].is_null() && thread["threadSource"] != "user")
    {
        return false;
    }
    agent_hud_agents::codex::read_receipts::desktop_unread(home)
        .is_some_and(|ids| !ids.contains(&id.to_ascii_lowercase()))
}

fn receipt(state: &Value) -> Option<(&str, bool)> {
    let revision = state["revision"]
        .as_str()
        .filter(|s| !s.trim().is_empty())?;
    let unread = match state.get("firstUnread")? {
        Value::Null => false,
        first if first["type"] == "threadStart" => true,
        first
            if first["type"] == "turn"
                && first["turnId"].as_str().is_some_and(|s| !s.is_empty()) =>
        {
            true
        }
        _ => return None,
    };
    Some((revision, unread))
}

fn reconcile(
    id: &str,
    read: bool,
    expected: Option<&str>,
    thread: &Value,
    home: &Path,
    update: impl FnOnce(Value) -> Result<Value>,
) -> Result<Value> {
    if thread["thread"]["id"] != id || thread["thread"]["ephemeral"] == true {
        return Err(Failure::IdentityConflict);
    }
    let (before, unread) = receipt(&thread["readState"])
        .ok_or_else(|| Failure::Unsupported("Codex read state".into()))?;
    if expected.is_some_and(|revision| revision != before) {
        return Err(Failure::Rejected("read state changed".into()));
    }
    // Desktop can still have a blue dot when the server has no receipt
    // (initial:<id>) or has cached an older read. Publish a fresh revision
    // on an explicit read so the next list/read can reconcile that dot.
    // An unread RPC can only mark from thread start. Preserve an existing
    // position unless the local Desktop sidebar explicitly disagrees and
    // the user has asked to restore that missing dot.
    if !read && unread && !desktop_shows_read(home, id, &thread["thread"]) {
        return Ok(json!({"revision":before,"previousRevision":before,"unread":unread}));
    }
    let operation = if read { "read" } else { "unread" };
    let result = update(json!({
        "threadId":id, "operation":{"type":operation}, "expectedRevision":before
    }))?;
    let (after, unread) = receipt(&result["readState"]).ok_or(Failure::AcceptanceUncertain)?;
    if after == before || unread == read {
        return Err(Failure::AcceptanceUncertain);
    }
    Ok(json!({"revision":after,"previousRevision":before,"unread":unread}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn thread(first: Value) -> Value {
        json!({"thread":{"id":"target"}, "readState":{"revision":"initial:target","firstUnread":first}})
    }

    #[test]
    fn explicit_marks_use_the_exact_thread_and_native_revision_in_both_directions() {
        for read in [false, true] {
            let mark = json!({"type":"threadStart"});
            let row = thread(if read { mark.clone() } else { Value::Null });
            let expected = read.then_some("initial:target");
            let result = reconcile("target", read, expected, &row, Path::new(""), |params| {
                let op = if read { "read" } else { "unread" };
                assert_eq!(params, json!({"threadId":"target", "operation":{"type":op}, "expectedRevision":"initial:target"}));
                let first = if read { Value::Null } else { mark };
                Ok(json!({"readState":{"revision":"next","firstUnread":first}}))
            }).unwrap();
            assert_eq!(
                result,
                json!({"unread":!read, "previousRevision":"initial:target","revision":"next"})
            );
        }
    }

    #[test]
    fn read_publishes_a_revision_even_when_only_desktop_shows_unread() {
        for before in ["initial:target", "older-read"] {
            let mut row = thread(Value::Null);
            row["readState"]["revision"] = json!(before);
            let ack = reconcile("target", true, None, &row, Path::new(""), |params| {
                assert_eq!(
                    params,
                    json!({"threadId":"target","expectedRevision":before,
                    "operation":{"type":"read"}})
                );
                Ok(json!({"readState":{"revision":"fresh","firstUnread":null}}))
            })
            .unwrap();
            assert_eq!(ack["previousRevision"], before);
            assert_eq!(ack["revision"], "fresh");
            assert_eq!(ack["unread"], false);
            assert!(
                reconcile("target", true, Some("stale"), &row, Path::new(""), |_| {
                    panic!("must not retry a newer revision")
                })
                .is_err()
            );
        }
    }

    #[test]
    fn only_an_explicitly_read_desktop_root_republishes_an_existing_unread() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        let id = "019b2c1e-0000-7000-8000-000000000001";
        let mut row = thread(json!({"type":"turn","turnId":"latest"}));
        row["thread"] = json!({"id":id,"originator":"Codex Desktop","source":"vscode",
            "threadSource":"user","parentThreadId":null,"attachedToThreadId":null});
        let no_write = |_| panic!("must preserve the first unread position");
        let unchanged = |row: &Value| {
            let ack = reconcile(id, false, Some("initial:target"), row, home, no_write).unwrap();
            assert_eq!(ack["revision"], "initial:target");
        };
        unchanged(&row);
        let db = rusqlite::Connection::open(home.join(".codex-global-state.sqlite")).unwrap();
        db.execute_batch(
            "CREATE TABLE settings(scope TEXT,key TEXT,value TEXT,PRIMARY KEY(scope,key))",
        )
        .unwrap();
        let key = format!("local:{}", "a".repeat(64));
        let save = |owners: Value| {
            let data = json!({"version":1,"unreadByIdentity":owners});
            db.execute("INSERT OR REPLACE INTO settings VALUES('global','electron-thread-read-state-v1',?1)",[data.to_string()]).unwrap();
        };
        save(json!({"one":{(key.clone()):[id]}}));
        unchanged(&row);
        save(json!({"one":{(key.clone()):[]},"two":{(key.clone()):[]}}));
        unchanged(&row);
        save(json!({"one":{(key):[]}}));
        for (field, value) in [
            ("parentThreadId", json!("parent")),
            ("attachedToThreadId", json!("attached")),
            ("source", json!("cli")),
            ("originator", json!("codex_vscode")),
            ("threadSource", json!("subagent")),
        ] {
            let mut other = row.clone();
            other["thread"][field] = value;
            unchanged(&other);
        }
        assert!(reconcile(id, false, Some("stale"), &row, home, no_write).is_err());
        for first in [
            json!({"type":"turn","turnId":"latest"}),
            json!({"type":"threadStart"}),
        ] {
            row["readState"]["firstUnread"] = first;
            let ack = reconcile(id, false, Some("initial:target"), &row, home, |params| {
                assert_eq!(
                    params,
                    json!({"threadId":id,"operation":{"type":"unread"},
                    "expectedRevision":"initial:target"})
                );
                Ok(json!({"readState":{"revision":"fresh","firstUnread":{"type":"threadStart"}}}))
            })
            .unwrap();
            assert_eq!(
                ack,
                json!({"previousRevision":"initial:target","revision":"fresh","unread":true})
            );
        }
    }

    #[test]
    fn never_overwrite_a_newer_or_ambiguous_receipt() {
        let row = thread(json!({"type":"turn","turnId":"latest"}));
        let no_write = |_| panic!("unexpected mutation");
        let home = Path::new("");
        assert!(reconcile("other", true, None, &row, home, no_write).is_err());
        assert!(reconcile("target", true, Some("old"), &row, home, no_write).is_err());
        assert!(reconcile("target", true, None, &thread(json!({})), home, no_write).is_err());
        let already = reconcile("target", false, None, &row, home, no_write).unwrap();
        assert_eq!(already["revision"], "initial:target");
        assert_eq!(already["unread"], true);
        let conflict = Failure::Rejected("read state changed".into());
        assert_eq!(
            reconcile("target", true, None, &row, home, |_| Err(conflict.clone())),
            Err(conflict)
        );
    }

    #[test]
    fn a_missing_or_contradictory_acknowledgement_is_not_success() {
        for ack in [
            json!({}),
            json!({"revision":"new","firstUnread":null}),
            json!({"revision":"initial:target","firstUnread":{"type":"threadStart"}}),
        ] {
            assert_eq!(
                reconcile(
                    "target",
                    false,
                    None,
                    &thread(Value::Null),
                    Path::new(""),
                    |_| Ok(json!({"readState":ack}))
                ),
                Err(Failure::AcceptanceUncertain)
            );
        }
    }
}
