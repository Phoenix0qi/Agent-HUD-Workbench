//! A click asks for a fresh, read-only check of this one card. It never
//! carries an answer and never sends. A late check after Cancel is harmless.
use super::super::workbench_question_input;
use super::{Bridge, Requests, Target, Value};
use std::{
    sync::PoisonError,
    thread,
    time::{Duration, Instant},
};

pub struct QuestionCheck {
    bridge: Bridge,
    requests: Requests,
    id: String,
    session: String,
    key: String,
}

impl Bridge {
    pub(crate) fn check(
        &self,
        id: String,
        session: String,
        key: String,
        requests: Requests,
    ) -> QuestionCheck {
        QuestionCheck {
            bridge: self.clone(),
            requests,
            id,
            session,
            key,
        }
    }
}

impl QuestionCheck {
    // Revalidate under the bridge lock, but release it for both the transcript
    // check and UIA. Do not block collection or an answer from another screen.
    fn current(&self, publish: Option<&Target>) -> Result<Target, String> {
        let mut state = self.bridge.0.lock().unwrap_or_else(PoisonError::into_inner);
        let target = state
            .targets
            .iter()
            .find(|t| t.id == self.id)
            .filter(|t| t.session() == self.session && t.question()["answerKey"] == self.key)
            .filter(|t| t.unique_in(&state.targets) && !state.attempted.contains(&t.id))
            .filter(|t| {
                self.requests
                    .deadline(&t.id)
                    .is_some_and(|end| end > super::super::now_ms())
            })
            .ok_or("原题已变化或不再等待回答，未发送。")?
            .clone();
        if let Some(prior) = publish {
            if prior != &target || state.busy {
                return Err("原题正在变化或处理中，未发送。请核对原题。".into());
            }
            state.confirmed_epoch = state.confirmed_epoch.wrapping_add(1);
            state.ready.insert(self.id.clone());
            state.publish(&self.requests);
        }
        Ok(target)
    }

    pub fn verify(self, after_open: bool) -> Result<Value, String> {
        self.run(after_open, |view| {
            workbench_question_input::check(view, after_open)
        })
    }

    pub(super) fn run(
        self,
        after_open: bool,
        probe: impl Fn(&Value) -> Result<bool, String>,
    ) -> Result<Value, String> {
        let original = self.current(None)?;
        let mut cursor = super::Rollout::default();
        if !original.still_pending(&mut cursor) {
            return Err("未确认到正在等待的原题，未发送。请检查原窗口。".into());
        }
        // Electron can briefly expose only the title while building the form.
        // A short retry is read-only. Never retry an edit, a click or a send.
        // A read-only background check can finish between painting the card
        // and this click. Reuse that brief positive for this exact target.
        // Submission always looks up the live form again before mutating it.
        let fresh = !after_open && {
            let s = self.bridge.0.lock().unwrap_or_else(PoisonError::into_inner);
            s.ready.contains(&self.id)
                && s.last_scan
                    .is_some_and(|at| at.elapsed() < Duration::from_millis(1100))
        };
        // A deep link may be accepted well before Desktop mounts its form.
        // Never reuse a pre-navigation scan. Only wait longer for controls
        // that may still be loading, never for an ambiguous or stale ticket.
        let started = Instant::now();
        let delays: &[u64] = if after_open {
            &[80, 140, 240, 360, 480, 600, 750, 900, 1000]
        } else {
            &[65, 140]
        };
        let mut result = if fresh {
            Ok(true)
        } else {
            probe(&original.view)
        };
        for &delay in delays {
            let pause = Duration::from_millis(delay);
            if matches!(result, Ok(true))
                || (after_open
                    && (result.is_err() || started.elapsed() + pause >= Duration::from_secs(5)))
            {
                break;
            }
            thread::sleep(pause);
            if self.current(None)? != original || !original.still_pending(&mut cursor) {
                return Err("原题已更换，未发送。".into());
            }
            result = probe(&original.view);
        }
        if !result? {
            return Err("仍无法核对原题，未发送。草稿已保留，请在 Codex 查看原题。".into());
        }
        if !original.still_pending(&mut cursor) {
            return Err("原题已关闭，未发送。".into());
        }
        let target = self.current(Some(&original))?;
        let mut card = target.view;
        card["id"] = target.id.into();
        card["answersQuestion"] = true.into();
        Ok(card)
    }
}
