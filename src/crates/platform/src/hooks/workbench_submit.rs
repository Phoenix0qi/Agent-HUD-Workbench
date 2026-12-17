//! Reads the question controls off the collector thread. A write is possible
//! only through the explicit native HUD submit command and a fresh rollout.
pub(super) mod check;
mod target;
use agent_hud_core::{
    codex_questions::{confirmed_since, Rollout},
    requests::Requests,
};
use serde_json::Value;
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, PartialEq)]
pub(super) struct Target {
    pub id: String,
    pub complete: bool,
    pub prefix: Option<agent_hud_core::codex_questions::Prefix>,
    pub view: Value,
    pub path: PathBuf,
    pub root: PathBuf,
    pub turn: String,
}
impl Target {
    fn session(&self) -> &str {
        self.view["sessionId"].as_str().unwrap_or_default()
    }
    fn question(&self) -> &Value {
        &self.view["questions"][0]
    }
}
fn ready_questions(targets: &[Target], available: impl Fn(&Value) -> bool) -> HashSet<String> {
    targets
        .iter()
        .filter(|t| t.unique_in(targets) && available(&t.view))
        .map(|t| t.id.clone())
        .collect()
}
struct State {
    targets: Vec<Target>,
    ready: HashSet<String>,
    attempted: HashSet<String>,
    busy: bool,
    worker: bool,
    confirmed_epoch: u64,
    last_scan: Option<Instant>,
}
impl State {
    fn publish(&self, requests: &Requests) {
        for t in &self.targets {
            let mut view = t.view.clone();
            // The HUD may wait for a positive background probe. A pending
            // question alone never authorizes submitting the form.
            if !self.attempted.contains(&t.id) && t.unique_in(&self.targets) {
                view["answerFix"] = "locateCodexQuestion".into();
                view["answersQuestion"] = self.ready.contains(&t.id).into();
            }
            requests.refresh_native(&t.id, view);
        }
    }
}
#[derive(Clone)]
pub(super) struct Bridge(Arc<Mutex<State>>);
impl Default for Bridge {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(State {
            targets: Vec::new(),
            ready: HashSet::new(),
            attempted: HashSet::new(),
            busy: false,
            worker: false,
            confirmed_epoch: 0,
            last_scan: None,
        })))
    }
}
impl Bridge {
    #[cfg(test)]
    pub(super) fn without_probe() -> Self {
        let bridge = Self::default();
        bridge.0.lock().unwrap().worker = true;
        bridge
    }
    pub fn sync(&self, targets: Vec<Target>, requests: &Requests) {
        let mut s = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        // Only unique, complete live forms reach this bridge. A duplicate
        // title or an owner appearing can temporarily withdraw a target.
        // Never forget a possible Send while its ticket is still alive.
        s.attempted.retain(|id| requests.deadline(id).is_some());
        let previous = std::mem::replace(&mut s.targets, targets);
        for t in previous {
            if !s.targets.contains(&t) {
                s.ready.remove(&t.id);
                requests.refresh_native(&t.id, t.view);
            }
        }
        s.publish(requests);
        if s.worker || s.targets.is_empty() {
            return;
        }
        s.worker = true;
        let bridge = self.clone();
        let requests = requests.clone();
        if thread::Builder::new()
            .name("Codex question controls".into())
            .spawn(move || bridge.probe(requests))
            .is_err()
        {
            s.worker = false;
        }
    }
    fn probe(&self, requests: Requests) {
        loop {
            let (targets, epoch) = {
                let mut s = self.0.lock().unwrap_or_else(PoisonError::into_inner);
                if s.targets.is_empty() {
                    s.worker = false;
                    return;
                }
                (s.targets.clone(), s.confirmed_epoch)
            };
            let mut ready = ready_questions(&targets, available);
            {
                let mut s = self.0.lock().unwrap_or_else(PoisonError::into_inner);
                // A slower background scan must not revoke a newer explicit check.
                if s.targets == targets && s.confirmed_epoch == epoch && !s.busy {
                    ready.retain(|id| !s.attempted.contains(id));
                    s.ready = ready;
                    s.last_scan = Some(Instant::now());
                    s.publish(&requests);
                }
            }
            thread::sleep(Duration::from_secs(2));
        }
    }
    pub fn prepare(&self, id: &str, decision: Value, requests: Requests) -> Submission {
        Submission {
            bridge: self.clone(),
            id: id.to_owned(),
            decision,
            requests,
        }
    }
}
use super::workbench_question_input::{answer, available};

/// Prepared under the hooks lock; sent on the native command's independent worker.
pub struct Submission {
    bridge: Bridge,
    id: String,
    decision: Value,
    requests: Requests,
}
impl Submission {
    pub fn send(self) -> Result<(), String> {
        let candidates = {
            let mut s = self.bridge.0.lock().unwrap_or_else(PoisonError::into_inner);
            if s.attempted.contains(&self.id) {
                return Err("这道题已请求提交，请先核对送达状态，避免重复发送。".into());
            }
            if s.busy || !s.ready.contains(&self.id) {
                return Err("暂时无法核对原题，未发送。请稍后在浮窗重试。".into());
            }
            s.busy = true;
            s.targets.clone()
        };
        let result = self.deliver(&candidates, answer);
        self.bridge
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .busy = false;
        result
    }
    fn deliver(
        &self,
        candidates: &[Target],
        submit: impl FnOnce(&Value, &Value, &dyn Fn() -> bool, &mut dyn FnMut()) -> Result<(), String>,
    ) -> Result<(), String> {
        let t = candidates
            .iter()
            .find(|t| t.id == self.id)
            .ok_or("原题已关闭。")?;
        let mut cursor = Rollout::default();
        if !t.unique_in(candidates) || !t.still_pending(&mut cursor) {
            return Err("当前活动会话中无法唯一确认这道题，请在 Codex 中回答。".into());
        }
        let expected = t.expected(&self.decision)?;
        // Keep the original rollout handle across the click. A replacement
        // file at the same path cannot confirm a previously sent answer.
        let mut file = std::fs::File::open(&t.path).map_err(|e| e.to_string())?;
        let mut offset = file.metadata().map_err(|e| e.to_string())?.len();
        self.requests
            .checked(&self.id, &self.decision, super::now_ms())?;
        {
            let mut s = self.bridge.0.lock().unwrap_or_else(PoisonError::into_inner);
            if s.targets != candidates
                || !s.ready.contains(&self.id)
                || !s.attempted.insert(self.id.clone())
            {
                return Err("原题状态发生变化，请重新查看。".into());
            }
        }
        // Recheck identity just before touching the form and again at its Send
        // button. An Invoke error can still mean delivery; never replay that case.
        let cursor = std::cell::RefCell::new(cursor);
        let verify = || {
            let eligible = {
                let s = self.bridge.0.lock().unwrap_or_else(PoisonError::into_inner);
                s.targets.iter().any(|target| target == t) && t.unique_in(&s.targets)
            };
            eligible
                && self
                    .requests
                    .deadline(&self.id)
                    .is_some_and(|deadline| deadline > super::now_ms())
                && t.still_pending(&mut cursor.borrow_mut())
        };
        let mut invoked = false;
        let sent = submit(&t.view, &self.decision, &verify, &mut || invoked = true);
        if !invoked {
            self.bridge
                .0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .attempted
                .remove(&self.id);
            return Err(sent
                .err()
                .unwrap_or_else(|| "原题未提交，请重新查看。".into()));
        }
        let until = Instant::now() + Duration::from_secs(8);
        let mut confirmed = false;
        while Instant::now() < until {
            if confirmed_since(&mut file, &mut offset, &t.turn, &expected).unwrap_or(false) {
                confirmed = true;
                break;
            }
            thread::sleep(Duration::from_millis(45));
        }
        let (state, reason) = if confirmed {
            ("confirmed", None)
        } else {
            (
                "uncertain",
                Some(
                    sent.err()
                        .unwrap_or_else(|| "Codex 尚未记录这道题的答案，请回到原会话核对。".into()),
                ),
            )
        };
        self.requests.note_native_delivery(
            &self.id,
            "codex",
            t.session(),
            state,
            reason.clone(),
            super::now_ms(),
        );
        if let Some(reason) = reason {
            return Err(reason);
        }
        self.requests.settle_native(&self.id);
        Ok(())
    }
}
fn answer_text<'a>(decision: &'a Value, key: &str) -> Result<&'a str, String> {
    let answers = decision["answers"].as_object().ok_or("请先回答问题。")?;
    let value = answers.get(key).ok_or("答案与原题不匹配。")?;
    let selected = value["selected"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let custom = value["custom"].as_str().filter(|v| !v.trim().is_empty());
    match (selected, custom) {
        ([], Some(v)) => Ok(v),
        ([v], None) => v.as_str().ok_or_else(|| "选项无效。".into()),
        _ => Err("请选择一个选项，或填写一个答案。".into()),
    }
}

#[cfg(test)]
#[path = "workbench_submit_tests.rs"]
mod tests;
