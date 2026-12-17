//! Only the native HUD and desktop workbench have these capabilities.
//! Never extend browser, MCP or phone offers with the desktop catalog.
use super::*;
use agent_hud_core::l10n::tr_in;
use delivery::{Failure, GoalResult};

pub(super) fn goal_command(text: &str) -> Option<&str> {
    let text = text.trim();
    if !text.get(..5)?.eq_ignore_ascii_case("/goal") {
        return None;
    }
    let rest = &text[5..];
    (rest.is_empty() || rest.starts_with(char::is_whitespace)).then(|| rest.trim())
}

pub(super) fn new_goal_refusal(language: Language) -> Value {
    refused(&tr_in(
        language,
        "Create a Codex conversation before setting a goal.",
    ))
}

pub(super) fn local(language: Language, zh: &'static str, en: &'static str) -> &'static str {
    if matches!(language, Language::ZhHans | Language::ZhHant) {
        zh
    } else {
        en
    }
}

impl Messaging {
    /// The sessions the person can send to, newest first, each with whether
    /// it takes words now and why not; and the folders each client starts a
    /// new session in. Only clients the window offers now are there.
    pub fn user_sessions(&mut self, host: &Host<'_>) -> Value {
        self.list_for_user(host, false)
    }

    /// Sends `text` to `target` as the person. Answers `{state, reason,
    /// sessionId}`, `state` being queued, taken, started, uncertain or
    /// refused.
    pub fn user_send(
        &mut self,
        target: &UserTarget,
        text: &str,
        host: &Host<'_>,
        now: i64,
    ) -> Result<Value> {
        self.send_for_user(target, text, host, now, false)
    }

    pub fn hud_user_sessions(
        &mut self,
        host: &Host<'_>,
        client: Option<&str>,
        id: Option<&str>,
    ) -> Value {
        if let (Some(client), Some(id)) = (client, id) {
            return self
                .user_chat()
                .hud_recipients(host, Some((client, id)))
                .unwrap_or_else(|_| json!({"sessions":[], "starts":[]}));
        }
        self.list_for_user(host, true)
    }

    pub fn hud_user_send(
        &self,
        target: &UserTarget,
        text: &str,
        host: &Host<'_>,
        now: i64,
    ) -> Result<Value> {
        self.user_chat().hud_send(target, text, host, now, false)
    }
}

impl UserChat {
    pub(super) fn hud_goal(
        &self,
        client: &str,
        id: &str,
        objective: &str,
        language: Language,
    ) -> Value {
        let reason = |zh, en| local(language, zh, en);
        if client != "codex" {
            return refused(reason(
                "目前只有 Codex 会话支持 /goal。",
                "Goals are only available for Codex conversations.",
            ));
        }
        if objective.is_empty() {
            return refused(reason(
                "请在 /goal 后输入目标。",
                "Enter an objective after /goal.",
            ));
        }
        let result = self.starts.set_hud_goal(id, objective);
        let note = match result {
            Ok(GoalResult::Set) => {
                reason("目标已设置，未另发消息。", "Goal set. No message was sent.")
            }
            Ok(GoalResult::Unchanged) => reason(
                "目标已设置，无需重复提交。",
                "This goal was already active.",
            ),
            Ok(GoalResult::Owned) => {
                return refused(reason(
                    "Codex 正在使用这个会话，请回到原窗口设置目标。",
                    "Codex has this conversation open. Set its goal there.",
                ))
            }
            Ok(GoalResult::Missing) => return refused(&words::unknown(language)),
            Ok(GoalResult::HasGoal) => {
                return refused(reason(
                    "已有目标，已保留。请在 Codex 中确认或修改。",
                    "Existing goal preserved. Review or change it in Codex.",
                ))
            }
            Err(Failure::AcceptanceUncertain) => {
                return json!({"state":"uncertain","reason":reason("请在 Codex 核对目标后再试。","Check the goal in Codex before retrying.")})
            }
            Err(Failure::Rejected(_) | Failure::Protocol(_)) => {
                return refused(reason(
                    "Codex 未接受目标，请在原窗口检查目标功能。",
                    "Codex did not accept this goal. Check goals in Codex.",
                ))
            }
            Err(error) => return refused(&plain(&error.to_string())),
        };
        json!({"state":"taken","reason":note,"sessionId":id})
    }
}
