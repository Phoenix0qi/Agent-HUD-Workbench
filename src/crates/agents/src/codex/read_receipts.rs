// Adapted for Agent HUD Workbench +54 from jazzenchen/agent-hud-open 6dea70b6 (Apache-2.0).
//! Whether the person has read a thread's latest reply, as Codex keeps it in
//! its database (`state_5.sqlite`, table `thread_read_receipts`, since its
//! migration 61; an older Codex has no such table). Each row names turns by
//! the same id as the rollout's `turn_id`: `last_published_turn` is the
//! latest turn that finished, and `first_unread_turn` the first one the
//! person has not read since. Codex sets that one as a turn finishes, only
//! while it is empty; opening the thread empties it (NULL); "mark unread"
//! sets a turn, or `''` for unread from the start. Turn ids are UUIDv7,
//! which sort by when they were made.
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    time::Duration,
};

/// One thread's receipt.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Receipt {
    pub first_unread: Option<String>,
    pub last_published: Option<String>,
    /// Opaque compare-and-set token, also returned by thread/read.
    pub revision: Option<String>,
}

impl Receipt {
    /// Whether the person has read `turn`'s reply since it came; None where
    /// the receipt does not say: Codex has recorded no turn as late as it
    /// yet, or the turn is not one of Codex's ids.
    pub fn seen(&self, turn: &str) -> Option<bool> {
        let turn = turn_id(turn)?;
        let published = turn_id(self.last_published.as_deref()?)?;
        if published < turn {
            return None;
        }
        Some(match self.first_unread.as_deref() {
            None => true,
            Some(first) => turn_id(first).is_some_and(|first| first > turn),
        })
    }
}

/// A turn id as it sorts: lowercase. None for one that is no UUID, as the id
/// a log without turn ids is given (`completed-…`).
fn turn_id(id: &str) -> Option<String> {
    let uuid = id.len() == 36
        && id.bytes().enumerate().all(|(at, byte)| match at {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        });
    uuid.then(|| id.to_ascii_lowercase())
}

/// The receipts of `threads` in the database of the Codex `home`, by thread
/// id; a thread with none is left out, and every one where this Codex keeps
/// no receipts. None where the database cannot be read now.
pub fn read(home: &Path, threads: &[&str]) -> Option<HashMap<String, Receipt>> {
    let database = home.join("state_5.sqlite");
    if !database.is_file() {
        return Some(HashMap::new());
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let db = Connection::open_with_flags(database, flags).ok()?;
    // A writer delays the look by 50 ms at most; it is read again next time.
    db.busy_timeout(Duration::from_millis(50)).ok()?;
    let known =
        "SELECT 1 FROM pragma_table_info('thread_read_receipts') WHERE name='last_published_turn'";
    let has = db.query_row(known, [], |_| Ok(())).optional().ok()?;
    if has.is_none() {
        return Some(HashMap::new());
    }
    // One consistent read for the whole page, including histories beyond the
    // snapshot. A single JSON parameter keeps large pages under SQLite's limit.
    let sql = "SELECT * FROM thread_read_receipts
               WHERE thread_id IN (SELECT value FROM json_each(?1))";
    let mut query = db.prepare(sql).ok()?;
    let revision = query.column_index("revision").ok();
    let mut rows = query.query([serde_json::to_string(threads).ok()?]).ok()?;
    let mut receipts = HashMap::new();
    while let Some(row) = rows.next().ok()? {
        receipts.insert(
            row.get("thread_id").ok()?,
            Receipt {
                first_unread: row.get("first_unread_turn").ok()?,
                last_published: row.get("last_published_turn").ok()?,
                revision: revision
                    .and_then(|i| row.get::<_, String>(i).ok())
                    .filter(|r| !r.trim().is_empty()),
            },
        );
    }
    Some(receipts)
}

/// The dots Desktop actually displays are saved independently of turn receipts.
/// No current identity is available to the HUD, so never combine identities or
/// execution hosts. An explicit empty array is different from unknown state.
pub fn desktop_unread(home: &Path) -> Option<HashSet<String>> {
    let db = Connection::open_with_flags(
        home.join(".codex-global-state.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    db.busy_timeout(Duration::ZERO).ok()?;
    let mut query = db
        .prepare(
            "SELECT value FROM settings WHERE scope='global'
         AND key='electron-thread-read-state-v1' LIMIT 2",
        )
        .ok()?;
    let mut rows = query.query([]).ok()?;
    let bytes = rows.next().ok()??.get_ref(0).ok()?.as_bytes().ok()?;
    if bytes.len() > 8 * 1024 * 1024 {
        return None;
    }
    let data: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    if rows.next().ok()?.is_some() || data["version"] != 1 {
        return None;
    }
    let identities = data["unreadByIdentity"].as_object()?;
    if identities.len() != 1 {
        return None;
    }
    let (identity, hosts) = identities.iter().next()?;
    if identity.trim().is_empty() {
        return None;
    }
    let mut local = hosts
        .as_object()?
        .iter()
        .filter_map(|(host, ids)| Some((host.strip_prefix("local:")?, ids)));
    let (key, ids) = local.next()?;
    if local.next().is_some() || key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    ids.as_array()?
        .iter()
        .map(|id| turn_id(id.as_str()?))
        .collect()
}

#[cfg(test)]
#[path = "read_receipts_tests.rs"]
mod tests;
