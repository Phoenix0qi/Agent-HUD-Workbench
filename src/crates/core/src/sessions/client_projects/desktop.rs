//! Desktop metadata is a read-only overlay. A sleeping Codex turn can go
//! hours without a rollout write. Never infer that it ended from silence.
use super::{stamp, ClientProjects, HashSet, Index, LogHead, Path, PathBuf, Value};
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::json;
use std::time::Duration;

/// Independent of state_5.sqlite and the project catalog: even a thread
/// without a published turn can have a dot in the sidebar.
#[derive(Default)]
pub(super) struct Sidebar {
    root: Option<PathBuf>,
    stamps: [Option<(u64, std::time::SystemTime)>; 2],
    checked: Option<i64>,
    unread: Option<HashSet<String>>,
    pending: bool,
}

impl ClientProjects {
    pub(crate) fn sidebar_rendered(&mut self) {
        self.sidebar.pending = false;
    }

    pub(crate) fn is_local_desktop(&self, log: &LogHead) -> bool {
        log.source == "codex"
            && log.client.as_deref() == Some("Desktop")
            && !log.live.is_subagent
            && !log.live.is_internal
            && log.live.parent_id.is_none()
            && self
                .sidebar
                .root
                .as_ref()
                .is_some_and(|root| log.path.starts_with(root))
    }

    pub(crate) fn desktop_unread(&self, log: &LogHead) -> Option<bool> {
        let ids = self.sidebar.unread.as_ref()?;
        self.is_local_desktop(log).then(|| ids.contains(&log.id))
    }

    /// Fetch the native compare-and-set tokens for just this page in one
    /// batch. Older listed conversations are not in the recent receipt cache.
    pub(crate) fn attach_desktop_receipts(&self, items: &mut [Value], page: &[usize]) {
        let Some(home) = self.sidebar.root.as_deref().and_then(Path::parent) else {
            return;
        };
        if page.is_empty() {
            return;
        }
        let ids = page
            .iter()
            .filter_map(|&i| items[i]["id"].as_str())
            .collect::<Vec<_>>();
        let Some(receipts) = agent_hud_agents::codex::read_receipts::read(home, &ids) else {
            return;
        };
        for &i in page {
            let row = &mut items[i];
            if let Some(receipt) = row["id"].as_str().and_then(|id| receipts.get(id)) {
                if let Some(revision) = &receipt.revision {
                    row["codexReadState"] =
                        json!({"revision":revision,"unread":receipt.first_unread.is_some()});
                }
            }
        }
    }
}

impl crate::AgentHudCore {
    pub(crate) fn refresh_desktop_unread(&mut self, now: i64) -> bool {
        let mut roots = self
            .provider_roots
            .iter()
            .filter(|(root, source)| *source == "codex" && root.ends_with("sessions"))
            .map(|(root, _)| root);
        let root = roots.next().filter(|first| {
            !self.demo
                && self.client_on(agent_hud_agents::split::CODEX_DESKTOP)
                && roots.all(|other| other == *first)
        });
        let cache = &mut self.session_projects.sidebar;
        let home = root.and_then(|root| root.parent());
        let stamps = [
            ".codex-global-state.sqlite",
            ".codex-global-state.sqlite-wal",
        ]
        .map(|name| home.and_then(|home| stamp(&home.join(name))));
        let same_root = cache.root.as_ref() == root;
        // Windows may reuse an open WAL without publishing a new timestamp.
        if same_root
            && cache.stamps == stamps
            && (stamps[0].is_none()
                || cache
                    .checked
                    .is_some_and(|at| (at..at + 1000).contains(&now)))
        {
            return cache.pending;
        }
        let next = home
            .filter(|_| stamps[0].is_some())
            .and_then(agent_hud_agents::codex::read_receipts::desktop_unread);
        let changed = cache.unread != next || (!same_root && next.is_some());
        cache.root = root.cloned();
        cache.stamps = stamps;
        cache.checked = Some(now);
        cache.unread = next;
        cache.pending |= changed;
        let pending = cache.pending;
        if changed {
            self.session_projects.revision = self.session_projects.revision.wrapping_add(1);
            self.sessions_checked = None;
        }
        pending
    }

    /// The HUD can show older unread conversations beyond the snapshot's
    /// recent rows. Never surface a raw ID from Desktop's unfiltered list.
    pub(crate) fn desktop_ids(&self) -> Option<(Vec<&str>, Vec<&str>)> {
        self.session_projects.sidebar.unread.as_ref()?;
        let mut all = Vec::new();
        let mut unread = Vec::new();
        for log in self.listed_sessions() {
            if let Some(dot) = self.session_projects.desktop_unread(log) {
                all.push(log.id.as_str());
                if dot {
                    unread.push(log.id.as_str());
                }
            }
        }
        for ids in [&mut all, &mut unread] {
            ids.sort_unstable();
            ids.dedup();
        }
        Some((all, unread))
    }
}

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
