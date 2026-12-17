//! The portable host's read-only fallback when Desktop exposes no question
//! channel for a thread. Dismissal uses the same request queue as native cards.
use super::workbench_submit::{Bridge, Submission, Target};
use crate::clients::codex::desktop::CodexDesktopObserver;
use agent_hud_core::{
    codex_questions::Rollout,
    requests::{Requests, Ticket},
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

pub(super) struct Workbench {
    pub home: PathBuf,
    cursors: HashMap<PathBuf, Rollout>,
    cards: HashMap<String, Option<Ticket>>,
    controls: Bridge,
}
impl Workbench {
    pub fn new(home: PathBuf) -> Self {
        Self {
            home,
            cursors: HashMap::new(),
            cards: HashMap::new(),
            controls: Bridge::default(),
        }
    }
    pub fn update(
        &mut self,
        sessions: &[Value],
        desktop: Option<&CodexDesktopObserver>,
        requests: &Requests,
    ) {
        let root = self.home.join("sessions").canonicalize().ok();
        let mut seen = HashSet::new();
        let mut cards = Vec::new();
        for session in sessions {
            let Some((id, turn, raw)) = candidate(session) else {
                continue;
            };
            if desktop.is_some_and(|observer| observer.has_question_state(id)) {
                continue;
            }
            let Some(root) = &root else { continue };
            let Some(path) = trusted(raw, root) else {
                continue;
            };
            let cursor = self.cursors.entry(path.clone()).or_default();
            if cursor.refresh(&path, id, turn).is_some() {
                cards.extend(
                    cursor
                        .forms(id)
                        .into_iter()
                        .map(|(card_id, mut view, complete)| {
                            view["turnId"] = turn.into();
                            Target {
                                prefix: cursor.checkpoint(),
                                complete,
                                id: card_id,
                                view,
                                path: path.clone(),
                                root: root.clone(),
                                turn: turn.to_owned(),
                            }
                        }),
                );
                seen.insert(path);
            }
        }
        self.cursors.retain(|path, _| seen.contains(path));
        let mut active = HashSet::new();
        for target in &cards {
            let id = &target.id;
            self.cards.entry(id.clone()).or_insert_with(|| {
                requests.register_native(id.clone(), target.view.clone(), super::now_ms())
            });
            active.insert(id.clone());
        }
        self.cards.retain(|id, _| {
            if active.contains(id) {
                return true;
            }
            requests.settle_native(id);
            false
        });
        let owner_cards = requests.views(super::now_ms());
        let ambiguous: HashSet<_> = cards
            .iter()
            .filter(|t| !t.unique_in(&cards))
            .map(|t| t.id.clone())
            .collect();
        cards.retain(|t| {
            !ambiguous.contains(&t.id)
                && !owner_cards.iter().any(|other| {
                    other["source"] == "codex"
                        && other["kind"] == "question"
                        && !other["id"]
                            .as_str()
                            .unwrap_or_default()
                            .starts_with("codex-rollout-question:")
                        && other["questions"]
                            .as_array()
                            .is_some_and(|qs| qs.iter().any(|q| t.includes(&q["question"])))
                })
        });
        self.controls.sync(cards, requests);
    }
    pub fn clear(&mut self, requests: &Requests) {
        self.controls.sync(Vec::new(), requests);
        self.cursors.clear();
        for (id, _) in self.cards.drain() {
            requests.settle_native(&id);
        }
    }
    pub fn prepare(&self, id: &str, decision: Value, requests: Requests) -> Submission {
        self.controls.prepare(id, decision, requests)
    }
    /// The core took its snapshot before this pass examined the appended
    /// records. Withdraw closed cards immediately, including when the native
    /// owner and transcript both reported a question between two passes.
    pub fn retain_pending(&self, rows: &mut Vec<Value>) {
        let answered_at_owner: HashSet<_> = rows
            .iter()
            .filter(|v| {
                v["source"] == "codex"
                    && v["toolName"] == "request_user_input_async"
                    && v["answersQuestion"] == true
                    && !v["id"]
                        .as_str()
                        .unwrap_or_default()
                        .starts_with("codex-rollout-question:")
            })
            .flat_map(|v| {
                let session = v["sessionId"].as_str().unwrap_or_default();
                v["questions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(move |q| {
                        Some((session.to_owned(), q["answerKey"].as_str()?.to_owned()))
                    })
            })
            .collect();
        rows.retain(|v| {
            let id = v["id"].as_str().unwrap_or_default();
            if !id.starts_with("codex-rollout-question:") {
                return true;
            }
            self.cards.contains_key(id)
                && !v["questions"].as_array().is_some_and(|qs| {
                    qs.iter().any(|q| {
                        answered_at_owner.contains(&(
                            v["sessionId"].as_str().unwrap_or_default().to_owned(),
                            q["answerKey"].as_str().unwrap_or_default().to_owned(),
                        ))
                    })
                })
        });
    }
}
fn candidate(session: &Value) -> Option<(&str, &str, &Path)> {
    let id = session["id"].as_str()?;
    let target = &session["navigationTarget"];
    if session["source"] != "codex"
        || session["clientId"] != "codex-desktop"
        || !matches!(session["state"].as_str(), Some("running" | "waiting"))
        || !matches!(
            target["kind"].as_str(),
            Some("codex-thread" | "codexThread")
        )
        || target["id"] != id
        || !super::origins::is_uuid(id)
        || !session["liveFacts"]["endedAt"].is_null()
        || !session["liveFacts"]["outcome"].is_null()
    {
        return None;
    }
    Some((
        id,
        session["liveFacts"]["turnId"].as_str()?,
        Path::new(session["logPath"].as_str()?),
    ))
}
pub(super) fn trusted(raw: &Path, root: &Path) -> Option<PathBuf> {
    if !raw.is_absolute()
        || raw.extension()? != "jsonl"
        || !raw.file_name()?.to_str()?.starts_with("rollout-")
    {
        return None;
    }
    let path = raw.canonicalize().ok()?;
    if !path.starts_with(root) {
        return None;
    }
    let meta = fs::metadata(&path).ok()?;
    (meta.is_file() && crate::os::user_transcript(&path, &meta)).then_some(path)
}

impl super::Hooks {
    pub fn update_sessions(
        &mut self,
        sessions: &[serde_json::Value],
        answer_codex_desktop: bool,
        answer_deepseek: bool,
    ) {
        if self.workbench.is_some() {
            // Installing the Harness plugin creates this channel; it can also
            // be installed or removed while the workbench is already running.
            let channel = crate::deepseek_plugin::channel_directory(&self.data);
            if answer_deepseek && channel.join("asks").is_dir() {
                if let Err(error) = self.start_deepseek_plugin() {
                    eprintln!("Agent HUD DeepSeek Harness requests: {error}");
                }
            } else {
                self.deepseek_plugin.take();
            }
        }
        if let Some(workbench) = &mut self.workbench {
            if !answer_codex_desktop {
                workbench.clear(&self.requests);
                self.desktop.take();
                return;
            }
            if self.desktop.is_none() {
                match crate::clients::codex::desktop::CodexDesktopObserver::start_questions(
                    workbench.home.clone(),
                    self.requests.clone(),
                    self.wake.clone(),
                ) {
                    Ok(observer) => self.desktop = Some(observer),
                    Err(error) => eprintln!("Agent HUD Codex Desktop questions: {error}"),
                }
            }
            workbench.update(sessions, self.desktop.as_ref(), &self.requests);
        }
        if let Some(observer) = &self.desktop {
            observer.update_sessions(sessions);
        }
    }
    pub fn workbench_questions_active(&self) -> Option<bool> {
        self.workbench.as_ref().map(|_| self.desktop.is_some())
    }
    pub fn observes_deepseek_plugin(&self) -> bool {
        self.deepseek_plugin.is_some()
    }
    pub fn retain_pending_questions(&self, approvals: &mut Vec<serde_json::Value>) {
        if let Some(workbench) = &self.workbench {
            workbench.retain_pending(approvals);
            if self.deepseek_plugin.is_none() {
                approvals.retain(|row| {
                    !row["id"]
                        .as_str()
                        .is_some_and(|id| id.starts_with("deepseek-plugin:"))
                });
            }
        }
    }
    pub fn prepare_question_check(
        &self,
        id: String,
        session: String,
        key: String,
    ) -> Result<super::QuestionCheck, String> {
        let workbench = self
            .workbench
            .as_ref()
            .ok_or("工作台没有正在等待的原题。")?;
        if !id.starts_with("codex-rollout-question:")
            || key.is_empty()
            || self
                .desktop
                .as_ref()
                .is_some_and(|d| d.has_question_state(&session))
        {
            return Err("原题已更新，请重新查看。".into());
        }
        Ok(workbench
            .controls
            .check(id, session, key, self.requests.clone()))
    }
    pub fn prepare_workbench_answer(
        &self,
        params: &serde_json::Value,
    ) -> Result<Option<Submission>, String> {
        let Some(id) = params["id"]
            .as_str()
            .filter(|id| id.starts_with("codex-rollout-question:"))
        else {
            return Ok(None);
        };
        let decision = &params["decision"];
        if decision["kind"] != "answer" {
            return Ok(None);
        }
        let workbench = self
            .workbench
            .as_ref()
            .ok_or("This workbench question has closed")?;
        let view = self.requests.checked(id, decision, super::now_ms())?;
        if view["sessionId"].as_str().is_some_and(|thread| {
            self.desktop
                .as_ref()
                .is_some_and(|observer| observer.has_question_state(thread))
        }) {
            return Err("Codex 已提供更新的问题状态，请重新打开该问题。".into());
        }
        Ok(Some(workbench.prepare(
            id,
            decision.clone(),
            self.requests.clone(),
        )))
    }
}

#[cfg(test)]
#[path = "workbench_questions_tests.rs"]
mod tests;
