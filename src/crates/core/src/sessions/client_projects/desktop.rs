//! Desktop metadata is a read-only overlay. A sleeping Codex turn can go
//! hours without a rollout write. Never infer that it ended from silence.
use super::{Index, Path, Value};
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::json;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Turn {
    id: String,
    start: i64,
    end: Option<i64>,
    outcome: Option<&'static str>,
}

impl Turn {
    // A racing rollout may already contain the next turn or its terminal
    // event. The database must never revive or close the wrong turn.
    pub(super) fn matches(&self, id: Option<&str>, started: Option<i64>, ended: bool) -> bool {
        if id == Some(self.id.as_str()) {
            return !ended || self.end.is_some();
        }
        started.is_none_or(|at| self.start > at)
    }

    pub(super) fn state(&self) -> &'static str {
        if self.end.is_some() {
            "idle"
        } else {
            "running"
        }
    }

    pub(super) fn at(&self) -> i64 {
        self.end.unwrap_or(self.start)
    }

    pub(super) fn apply(&self, row: &mut Value) {
        if row["state"] == "waiting" {
            return;
        }
        let facts = &row["liveFacts"];
        let parse = |v: &Value| v.as_str().and_then(crate::database::metering::date_ms);
        let id = facts["turnId"].as_str();
        let same = id == Some(self.id.as_str());
        let observed = parse(&row["updatedAt"]).unwrap_or(0).max(self.at());
        row["state"] = json!(self.state());
        row["stateOrigin"] = json!("codexTurn");
        row["updatedAt"] = crate::iso(observed);
        if !same {
            row["liveFacts"] =
                json!({"requests":[], "activity":null, "message":null, "limitedUntil":null});
        }
        let facts = &mut row["liveFacts"];
        facts["turnId"] = json!(self.id);
        if !same || facts["turnStartedAt"].is_null() {
            facts["turnStartedAt"] = crate::iso(self.start);
        }
        if self.end.is_some() {
            if facts["endedAt"].is_null() {
                facts["endedAt"] = self.end.map(crate::iso).unwrap_or(Value::Null);
            }
            if facts["outcome"].is_null() {
                facts["outcome"] = json!(self.outcome);
            }
            facts["activity"] = Value::Null;
        }
        facts["observedAt"] = crate::iso(observed);
        facts["lastEventAt"] = crate::iso(observed);
    }
}

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(Duration::ZERO)?;
    Ok(db)
}

/// The desktop's current project membership is authoritative for its own
/// threads only. Do not group a CLI checkout or a remote host by these rules.
pub(super) fn refresh(home: &Path, index: &mut Index) -> rusqlite::Result<()> {
    let db = open(&home.join("state_5.sqlite"))?;
    let mut query = db.prepare(
        "SELECT id,archived,cwd FROM threads
         WHERE thread_source='user' AND originator='Codex Desktop'",
    )?;
    let mut threads = Vec::new();
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if row.get::<_, bool>(1)? {
            index.archived.insert(id);
            continue;
        }
        let cwd: Option<String> = row.get(2)?;
        if index.resolve(&id, cwd.as_deref()).is_none() {
            index.projectless.insert(id.clone());
        }
        threads.push(id);
    }
    let history = home.join("thread_history_1.sqlite");
    if !history.is_file() || threads.is_empty() {
        return Ok(());
    }
    // Only threads without a turn need an emptiness check. No message or
    // title leaves SQLite, and older clients may lack these optional fields.
    let mut placeholder = db
        .prepare(
            "SELECT created_at_ms FROM threads WHERE id=?1 AND tokens_used=0
         AND COALESCE(first_user_message,'')='' AND COALESCE(title,'')=''",
        )
        .ok();
    let cutoff = chrono::Utc::now().timestamp_millis() - 120_000;
    let mut history_db = open(&history)?;
    let tx = history_db.transaction()?;
    // idx_thread_turns_page gives one seek per user thread. Do not read
    // thread_items, prompts, tool results or a second copy of the transcript.
    let mut latest = tx.prepare(
        "SELECT turn_id,status,started_at,completed_at FROM thread_turns
         WHERE thread_id=?1 ORDER BY rollout_ordinal DESC LIMIT 1",
    )?;
    for id in threads {
        let row = latest
            .query_row([&id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                ))
            })
            .optional()?;
        let Some((turn_id, status, start, end)) = row else {
            // A just-created thread can be committed before its first turn.
            // Only old, empty placeholders are candidates, and the live log
            // must independently confirm there is no conversation.
            if let Some(check) = placeholder.as_mut() {
                let created = check
                    .query_row([&id], |r| r.get::<_, Option<i64>>(0))
                    .optional()?
                    .flatten();
                if created.is_some_and(|at| at > 0 && at < cutoff) {
                    index.placeholders.insert(id);
                }
            }
            continue;
        };
        let Some(start) = start.and_then(millis) else {
            continue;
        };
        let end = end.and_then(millis);
        let outcome = match (status.as_str(), end) {
            ("inProgress", None) => None,
            ("completed", Some(_)) => Some("completed"),
            ("interrupted", Some(_)) => Some("interrupted"),
            ("failed", Some(_)) => Some("failed"),
            _ => continue,
        };
        if turn_id.is_empty() || end.is_some_and(|at| at < start) {
            continue;
        }
        index.turns.insert(
            id,
            Turn {
                id: turn_id,
                start,
                end,
                outcome,
            },
        );
    }
    Ok(())
}

fn millis(at: i64) -> Option<i64> {
    match at {
        1..=9_999_999_999 => at.checked_mul(1000),
        1_000_000_000_000..=9_999_999_999_999 => Some(at),
        _ => None,
    }
}
