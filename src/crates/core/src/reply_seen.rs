// Adapted for Agent HUD Workbench +54 from jazzenchen/agent-hud-open 4b0a1a29 (Apache-2.0).
//! Whether the person has seen a session's latest reply in the session's own
//! app since it came (`replySeen`, Open #290), so that the HUD can let go of
//! the reminder it keeps for that turn. Each app's own record says it:
//!
//! - Codex: its read receipts (`codex::read_receipts`), against the turn.
//! - Antigravity's app: when the person last looked at the conversation
//!   (`antigravity::viewed`), against when the turn ended.
//! - The Claude desktop app: when the session's tab was last brought to the
//!   front (`ClaudeDesktopIndex::focused`), against when the turn ended.
//!
//! Any other session, and one whose latest turn has not ended, has no answer.
//!
//! The files are looked at by the cheap look and by each pass, for the
//! sessions the last snapshot listed, and read again only where they
//! changed. The answer is worked out at each render, against the session's
//! own latest facts. Nothing listed depends on it: a change here leaves the
//! usage projection as it is.
use crate::AgentHudCore;
use agent_hud_agents::{
    antigravity::viewed,
    codex::read_receipts::{self, Receipt},
    transcript::metering::date_ms,
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};

/// When a file was last written and its size.
type Stamp = Option<(SystemTime, u64)>;

#[derive(Default)]
pub(crate) struct ReplySeen {
    /// The receipts in each Codex home's database, of the threads asked.
    codex: HashMap<PathBuf, Receipts>,
    /// When the person last looked at each Antigravity conversation listed,
    /// by session id.
    antigravity: HashMap<String, Viewed>,
    /// The answers for the sessions listed, by source and id, as last
    /// worked out.
    answers: HashMap<(String, String), bool>,
    /// A manual mark can change twice between passes without changing
    /// replySeen. Track its native revision even on an unfinished turn.
    states: HashMap<String, (bool, String)>,
    /// Bumped when one of them changes.
    revision: u64,
}

/// A Codex database's receipts as last read.
#[derive(Default)]
struct Receipts {
    /// The database's stamp and that of what is not in it yet (`-wal`).
    stamp: [Stamp; 2],
    checked: Option<Instant>,
    asked: BTreeSet<String>,
    receipts: HashMap<String, Receipt>,
}

/// An Antigravity annotation as last read.
struct Viewed {
    file: PathBuf,
    stamp: Stamp,
    at: Option<i64>,
}

impl ReplySeen {
    pub(crate) fn revision(&self) -> u64 {
        self.revision
    }

    /// Reads again what changed for the sessions `rows` list; true when that
    /// changes an answer. `codex` holds the Codex homes, `claude` the Claude
    /// desktop app's focus times.
    pub(crate) fn refresh(
        &mut self,
        rows: &[&Value],
        codex: &[PathBuf],
        claude: &HashMap<String, i64>,
    ) -> bool {
        let threads = rows
            .iter()
            .filter(|row| row["source"] == "codex")
            .filter_map(|row| Some(row["id"].as_str()?.to_owned()))
            .collect::<BTreeSet<_>>();
        self.codex.retain(|home, _| codex.contains(home));
        for home in codex {
            let database = home.join("state_5.sqlite");
            let stamp = [stamp(&database), stamp(&wal(&database))];
            let known = self.codex.entry(home.clone()).or_default();
            // A live WAL can be reused in place. On Windows neither its size
            // nor its write time has to change until the writer closes it.
            if known.stamp == stamp
                && threads.is_subset(&known.asked)
                && (stamp[1].is_none()
                    || known
                        .checked
                        .is_some_and(|at| at.elapsed() < Duration::from_secs(3)))
            {
                continue;
            }
            let ids = threads.iter().map(String::as_str).collect::<Vec<_>>();
            let receipts = match ids.is_empty() {
                true => Some(HashMap::new()),
                false => read_receipts::read(home, &ids),
            };
            // One a writer holds is read next time.
            if let Some(receipts) = receipts {
                *known = Receipts {
                    stamp,
                    checked: Some(Instant::now()),
                    asked: threads.clone(),
                    receipts,
                };
            } else {
                // A busy file is not evidence that an earlier positive still applies.
                *known = Receipts::default();
            }
        }
        let mut antigravity = HashMap::new();
        for row in rows.iter().filter(|row| row["source"] == "antigravity") {
            let (Some(id), Some(log)) = (row["id"].as_str(), row["logPath"].as_str()) else {
                continue;
            };
            let Some(file) = viewed::annotation(Path::new(log)) else {
                continue;
            };
            let stamp = stamp(&file);
            let kept = self.antigravity.remove(id);
            let at = match kept {
                Some(kept) if kept.file == file && kept.stamp == stamp => kept.at,
                _ => view_time(&file, stamp),
            };
            antigravity.insert(id.to_owned(), Viewed { file, stamp, at });
        }
        self.antigravity = antigravity;
        let answers = rows
            .iter()
            .filter_map(|row| {
                let key = (
                    row["source"].as_str()?.to_owned(),
                    row["id"].as_str()?.to_owned(),
                );
                Some((key, self.of(row, claude)?))
            })
            .collect::<HashMap<_, _>>();
        let states = threads
            .into_iter()
            .filter_map(|id| {
                let receipt = self.receipt(&id)?;
                Some((
                    id,
                    (receipt.first_unread.is_some(), receipt.revision.clone()?),
                ))
            })
            .collect::<HashMap<_, _>>();
        if answers == self.answers && states == self.states {
            return false;
        }
        self.answers = answers;
        self.states = states;
        self.revision = self.revision.wrapping_add(1);
        true
    }

    fn receipt(&self, id: &str) -> Option<&Receipt> {
        // Duplicate thread ids in different Codex homes must not clear a badge.
        let mut candidates = self.codex.values().filter_map(|db| db.receipts.get(id));
        let receipt = candidates.next()?;
        candidates.next().is_none().then_some(receipt)
    }

    /// Whether the person has seen the latest reply of the session `row`
    /// shows, by its own `liveFacts`; None where nothing says.
    pub(crate) fn of(&self, row: &Value, claude: &HashMap<String, i64>) -> Option<bool> {
        let facts = &row["liveFacts"];
        let ended = facts["endedAt"].as_str().and_then(date_ms)?;
        let id = row["id"].as_str()?;
        match row["source"].as_str()? {
            "codex" => self.receipt(id)?.seen(facts["turnId"].as_str()?),
            "antigravity" => Some(self.antigravity.get(id)?.at? >= ended),
            "claude" => Some(*claude.get(id)? >= ended),
            _ => None,
        }
    }
}

impl AgentHudCore {
    /// Looks again at whether the person saw the latest replies of the
    /// sessions the last snapshot listed; true when an answer changed.
    pub(crate) fn refresh_reply_seen(&mut self) -> bool {
        let rows = match &self.listed_rows {
            Some((_, listed)) => listed.rows().collect::<Vec<_>>(),
            None => Vec::new(),
        };
        let mut homes = Vec::new();
        for (root, source) in &self.provider_roots {
            let home = root.parent().filter(|_| *source == "codex");
            if let Some(home) = home.filter(|home| !homes.iter().any(|known| known == home)) {
                homes.push(home.to_path_buf());
            }
        }
        let claude = &self.claude_desktop.index.focused;
        self.reply_seen.refresh(&rows, &homes, claude)
    }

    /// Writes `replySeen` into the rows where it is known.
    pub(crate) fn mark_replies_seen(&self, sessions: &mut [Value]) {
        let claude = &self.claude_desktop.index.focused;
        for row in sessions {
            if row["source"] == "codex" {
                if let Some((unread, revision)) = row["id"]
                    .as_str()
                    .and_then(|id| self.reply_seen.states.get(id))
                {
                    row["codexReadState"] = json!({"unread":unread, "revision":revision});
                }
            }
            if let Some(seen) = self.reply_seen.of(row, claude) {
                row["replySeen"] = json!(seen);
            }
        }
    }
}

fn wal(database: &Path) -> PathBuf {
    let mut log = database.as_os_str().to_owned();
    log.push("-wal");
    PathBuf::from(log)
}

fn stamp(file: &Path) -> Stamp {
    let meta = fs::metadata(file).ok()?;
    Some((meta.modified().ok()?, meta.len()))
}

/// What an annotation says of when the person last looked. One of more
/// than 64 KiB is no annotation of Antigravity's.
fn view_time(file: &Path, stamp: Stamp) -> Option<i64> {
    if stamp?.1 > 64 * 1024 {
        return None;
    }
    viewed::viewed_at(&fs::read_to_string(file).ok()?)
}
