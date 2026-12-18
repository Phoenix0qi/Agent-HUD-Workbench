//! Read the clients' project assignments separately from usage. An assignment
//! changes the grouping and label, never a session's cwd or delivery target.
use super::pagination::preview_project_key as key;
use crate::{projects, LogHead};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::SystemTime,
};
mod desktop;
mod read;

#[derive(Clone, PartialEq, Eq, Debug)]
struct Project {
    root: String,
    label: String,
}

#[derive(Default, PartialEq, Eq)]
struct Index {
    by_session: HashMap<String, Project>,
    by_folder: HashMap<String, Project>,
    // Only primary roots are offers. A secondary folder is a lookup alias.
    updated: HashMap<String, i64>,
    ambiguous: HashSet<String>,
    projectless: HashSet<String>,
    // Only a matching per-thread output directory can corroborate an
    // unassigned desktop chat when the explicit list is incomplete.
    projectless_folders: HashMap<String, HashSet<String>>,
    archived: HashSet<String>,
    placeholders: HashSet<String>,
    turns: HashMap<String, desktop::Turn>,
}

impl Index {
    fn add(&mut self, name: &str, paths: Vec<&str>, updated: i64) -> Option<Project> {
        let mut paths = paths.into_iter().filter(|s| !s.trim().is_empty());
        let root = paths.next()?;
        let age = self.updated.entry(key(root)).or_default();
        *age = (*age).max(updated);
        let project = Project {
            root: root.to_owned(),
            label: name.trim().to_owned(),
        };
        for path in std::iter::once(root).chain(paths) {
            let folder = key(path);
            if let Some(previous) = self.by_folder.get(&folder) {
                let previous_root = key(&previous.root);
                let current_root = key(root);
                // A move can add the previous project's root as a secondary
                // folder. Keep the original project's own root unambiguous.
                if current_root == folder {
                    self.ambiguous.remove(&folder);
                    self.by_folder.insert(folder, project.clone());
                } else if previous_root != folder && previous_root != current_root {
                    self.ambiguous.insert(folder);
                }
            } else {
                self.by_folder.insert(folder, project.clone());
            }
        }
        Some(project)
    }

    fn folder(&self, cwd: &str) -> Option<&Project> {
        let folder = key(cwd);
        if self.ambiguous.contains(&folder) {
            return None;
        }
        self.by_folder.get(&folder)
    }

    fn resolve(&self, id: &str, cwd: Option<&str>) -> Option<&Project> {
        // Do not fold all nested repositories into a broad workspace root.
        self.by_session.get(id).or_else(|| self.folder(cwd?))
    }

    fn projectless(&self, id: &str, cwd: Option<&str>) -> bool {
        if self.projectless.contains(id) {
            return true;
        }
        let (Some(folders), Some(cwd)) = (self.projectless_folders.get(id), cwd) else {
            return false;
        };
        let folder = key(cwd);
        !self.by_session.contains_key(id)
            && !self.by_folder.contains_key(&folder)
            && folders.contains(&folder)
    }
}

type CatalogInput = (PathBuf, Option<(u64, SystemTime)>);

#[derive(Default)]
pub(crate) struct ClientProjects {
    codex: Index,
    sidebar: desktop::Sidebar,
    deepseek: Index,
    inputs: Option<Vec<CatalogInput>>,
    enabled: (bool, bool),
    checked: Option<i64>,
    refreshed: Option<i64>,
    pub(crate) revision: u64,
}

fn stamp(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = path.metadata().ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

impl ClientProjects {
    pub(super) fn refresh(
        &mut self,
        now: i64,
        roots: &[(PathBuf, &'static str)],
        codex: bool,
        deepseek: bool,
    ) -> bool {
        if self.enabled == (codex, deepseek)
            && self
                .checked
                .is_some_and(|at| (at..at + 1000).contains(&now))
        {
            return false;
        }
        self.enabled = (codex, deepseek);
        self.checked = Some(now);
        let home = |id| {
            roots
                .iter()
                .find(|(path, source)| *source == id && path.ends_with("sessions"))
                .and_then(|(path, _)| path.parent())
        };
        let codex = if codex { home("codex") } else { None };
        let deepseek = if deepseek { home("deepseek") } else { None };
        let mut inputs = Vec::new();
        let mut watch = |path: PathBuf| {
            let m = stamp(&path);
            inputs.push((path, m));
        };
        if let Some(home) = codex {
            for file in [
                ".codex-global-state.sqlite",
                ".codex-global-state.sqlite-wal",
                ".codex-global-state.json",
                "state_5.sqlite",
                "state_5.sqlite-wal",
                "thread_history_1.sqlite",
                "thread_history_1.sqlite-wal",
            ] {
                watch(home.join(file));
            }
        }
        if let Some(home) = deepseek {
            watch(home.join("storages/workspace.json"));
        }
        // Windows can delay last-write timestamps on an open, reused WAL.
        // Recheck the small catalog even when size and mtime did not change.
        if Some(&inputs) == self.inputs.as_ref()
            && (codex.is_none()
                || self
                    .refreshed
                    .is_some_and(|at| (at..at + 4000).contains(&now)))
        {
            return false;
        }
        let next_codex = codex
            .map(read::codex)
            .unwrap_or_else(|| Some(Index::default()));
        let next_deepseek = deepseek
            .map(read::deepseek)
            .unwrap_or_else(|| Some(Index::default()));
        // A partial rewrite is retried, preserving the last complete index.
        self.refreshed = Some(now);
        self.inputs = (next_codex.is_some() && next_deepseek.is_some()).then_some(inputs);
        let mut changed = false;
        for (index, new) in [
            (&mut self.codex, next_codex),
            (&mut self.deepseek, next_deepseek),
        ] {
            if let Some(next) = new {
                if next != *index {
                    *index = next;
                    changed = true;
                }
            }
        }
        if changed {
            self.revision = self.revision.wrapping_add(1);
        }
        changed
    }

    pub(super) fn roots(&self) -> impl Iterator<Item = (&'static str, &str, &str, i64)> {
        [("codex", &self.codex), ("deepseek", &self.deepseek)]
            .into_iter()
            .flat_map(|(source, index)| {
                index.updated.iter().filter_map(move |(folder, updated)| {
                    let project = index.by_folder.get(folder)?;
                    Some((
                        source,
                        project.root.as_str(),
                        project.label.as_str(),
                        *updated,
                    ))
                })
            })
    }

    fn index(&self, source: &str) -> Option<&Index> {
        match source {
            "codex" => Some(&self.codex),
            "deepseek" => Some(&self.deepseek),
            _ => None,
        }
    }
    pub(crate) fn hidden(&self, log: &LogHead) -> bool {
        if self.archived(&log.source, &log.id) {
            return true;
        }
        if !log.live.turns.is_empty()
            || log.live.last_message_at.is_some()
            || log.usage.total() != 0
        {
            return false;
        }
        match log.source.as_str() {
            "codex" => self.codex.placeholders.contains(&log.id),
            // Harness creates a compressed session containing only its initial
            // policies. Require the client's scratch assignment, a complete
            // decode, and no evidence of a conversation. Never guess from a
            // folder name alone. A first prompt restores the very same row.
            "deepseek" => {
                self.deepseek.projectless.contains(&log.id)
                    && log.title == "default-workspace"
                    && log.decoded_complete
                    && !log.live.is_subagent
                    && log.prompts.first.is_none()
                    && log
                        .updated_at
                        .zip(self.checked)
                        .is_some_and(|(at, now)| at > 0 && at < now - 120_000)
            }
            _ => false,
        }
    }

    // Use the same live turn when filtering, counting and rendering. The
    // serialized facts intentionally hide a parent's end while children work.
    fn matching_turn(&self, id: &str, live: &crate::LiveLog) -> Option<&desktop::Turn> {
        let turn = self.codex.turns.get(id)?;
        let current = live.turns.back();
        turn.matches(
            current.and_then(|t| t.id.as_deref()),
            current.and_then(|t| t.started.or_else(|| (!t.running).then_some(t.observed))),
            current.is_some_and(|t| !t.running),
        )
        .then_some(turn)
    }
    pub(crate) fn desktop_state(&self, log: &LogHead) -> Option<(&'static str, i64)> {
        if log.source != "codex" {
            return None;
        }
        let turn = self.matching_turn(&log.id, &log.live)?;
        Some((turn.state(), turn.at()))
    }

    pub(crate) fn apply_turn(&self, row: &mut Value, live: &crate::LiveLog) {
        if row["source"] == "codex" {
            if let Some(turn) = row["id"]
                .as_str()
                .and_then(|id| self.matching_turn(id, live))
            {
                turn.apply(row);
            }
        }
    }

    pub(crate) fn archived(&self, source: &str, id: &str) -> bool {
        self.index(source).is_some_and(|x| x.archived.contains(id))
    }
    pub(crate) fn archived_row(&self, row: &Value) -> bool {
        self.archived(
            row["source"].as_str().unwrap_or_default(),
            row["id"].as_str().unwrap_or_default(),
        )
    }
    pub(super) fn id(&self, log: &LogHead) -> Option<String> {
        if let Some(index) = self.index(&log.source) {
            if index.projectless(&log.id, log.cwd.as_deref()) {
                return None;
            }
            if let Some(project) = index.resolve(&log.id, log.cwd.as_deref()) {
                return Some(project.root.clone());
            }
        }
        projects::project_id(log.cwd.as_deref())
    }
    pub(super) fn label<'a>(&'a self, log: &LogHead) -> Option<&'a str> {
        let index = self.index(&log.source)?;
        if index.projectless(&log.id, log.cwd.as_deref()) {
            return None;
        }
        let label = &index.resolve(&log.id, log.cwd.as_deref())?.label;
        (!label.is_empty()).then_some(label)
    }
    pub(super) fn filter(&self, id: &str) -> String {
        if id.starts_with("claude-project:") {
            return id.to_owned();
        }
        let root = self.codex.folder(id).or_else(|| self.deepseek.folder(id));
        root.map(|p| p.root.clone())
            .unwrap_or_else(|| projects::normalize(id))
    }
    pub(crate) fn apply(&self, session: &mut Value) {
        let Some(index) = session["source"].as_str().and_then(|s| self.index(s)) else {
            return;
        };
        let Some(id) = session["id"].as_str() else {
            return;
        };
        if index.projectless(id, session["cwd"].as_str()) {
            session["project"] = Value::Null;
            session["projectless"] = json!(true);
        } else if let Some(p) = index.resolve(id, session["cwd"].as_str()) {
            session["project"] = json!(p.root);
            if !p.label.is_empty() {
                session["projectLabel"] = json!(p.label);
            }
        }
    }
}
