//! Local Codex questions own a core ticket. A result stays with its originating
//! session across turns and may be fetched again after a lost MCP response.
use agent_hud_core::requests::{hud_question, Requests, Ticket};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{mpsc::RecvTimeoutError, Arc, Condvar, Mutex, PoisonError},
    time::{Duration, Instant},
};
use uuid::Uuid;

const MAX_PENDING: usize = 32;
const MAX_ENTRIES: usize = 256;
const KEEP: Duration = Duration::from_secs(900);
const UNKNOWN: &str = "当前会话中没有这道 HUD 追问。";

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Question {
    question: String,
    #[serde(default)]
    options: Vec<String>,
}

fn readable(text: &str, limit: usize, multiline: bool) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= limit
        && !text
            .chars()
            .any(|c| c.is_control() && !(multiline && matches!(c, '\r' | '\n' | '\t')))
}

impl Question {
    fn parse(arguments: &Value) -> Result<Self, String> {
        let q: Self = serde_json::from_value(arguments.clone()).map_err(|_| "追问参数无效。")?;
        if !readable(&q.question, 1000, true)
            || q.options.len() > 8
            || q.options.iter().enumerate().any(|(i, s)| {
                !readable(s, 200, false)
                    || q.options[..i].iter().any(|prev| prev.trim() == s.trim())
            })
        {
            return Err("请填写追问，可添加最多 8 个不同的选项。".into());
        }
        Ok(q)
    }

    fn view(&self, session: &str, turn: Option<&str>, id: &str) -> Value {
        let options: Vec<_> = self
            .options
            .iter()
            .map(|s| json!({"label":s,"description":null}))
            .collect();
        json!({"id":id,"source":"codex","client":"codex-desktop","vendor":"Codex","sessionId":session,"turnId":turn,
            "title":self.question,"summary":self.question,"toolName":hud_question::TOOL,"kind":"question",
            "input":"","createdAt":chrono::Utc::now().to_rfc3339(),"allowsAlways":false,"answersQuestion":true,
            "questions":[{"id":id,"answerKey":id,"question":self.question,"header":null,"multiSelect":false,"options":options}]})
    }
}

#[derive(Default)]
pub(crate) struct HudQuestions(Mutex<HashMap<String, Arc<Entry>>>);

struct Entry {
    id: String,
    session: String,
    turn: Option<String>,
    call: String,
    question: Question,
    requests: Requests,
    // None while waiting. The answer/status is immutable once settled.
    result: Mutex<Option<(Instant, Value)>>,
    changed: Condvar,
}
impl Entry {
    /// The core removes the live card while holding its pending lock. Both
    /// entry points wait for the same ticket receiver to publish the winner.
    fn submit(&self, decision: &Value) -> Result<Value, String> {
        let view = self
            .question
            .view(&self.session, self.turn.as_deref(), &self.id);
        hud_question::text(&view, decision)?;
        if let Err(error) =
            self.requests
                .answer(&self.id, decision, chrono::Utc::now().timestamp_millis())
        {
            if self.requests.deadline(&self.id).is_some() {
                return Err(error);
            }
        }
        let result = self.result.lock().unwrap_or_else(PoisonError::into_inner);
        let result = self
            .changed
            .wait_while(result, |slot| slot.is_none())
            .unwrap_or_else(PoisonError::into_inner);
        Ok(result.as_ref().expect("ticket completed").1.clone())
    }

    fn retained(&self) -> bool {
        self.result
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .is_none_or(|(at, _)| at.elapsed() < KEEP)
    }

    fn read(&self, wait: Duration) -> Value {
        let result = self.result.lock().unwrap_or_else(PoisonError::into_inner);
        let (result, _) = self
            .changed
            .wait_timeout_while(result, wait, |v| v.is_none())
            .unwrap_or_else(PoisonError::into_inner);
        result
            .as_ref()
            .map(|(_, v)| v.clone())
            .unwrap_or_else(|| json!({"requestId":self.id,"status":"pending"}))
    }
    fn finish(&self, status: &str, answer: Option<&str>) {
        let mut result = self.result.lock().unwrap_or_else(PoisonError::into_inner);
        if result.is_none() {
            let mut value = json!({"requestId":self.id,"status":status});
            if let Some(text) = answer {
                value["answer"] = text.into()
            }
            *result = Some((Instant::now(), value));
            self.changed.notify_all();
        }
    }
    fn collect(&self, ticket: Ticket, view: Value, created_ms: i64) {
        let hard_deadline = Instant::now() + Duration::from_millis(hud_question::HOLD_MS);
        let mut deadline_ms = ticket.deadline_ms;
        loop {
            let remaining = deadline_ms
                .saturating_sub(chrono::Utc::now().timestamp_millis())
                .max(0);
            let wait = Duration::from_millis(remaining as u64)
                .min(hard_deadline.saturating_duration_since(Instant::now()));
            match ticket.response.recv_timeout(wait) {
                Ok(Some(decision)) => {
                    match hud_question::text(&view, &decision) {
                        Ok(text) => self.finish("answered", Some(text)),
                        Err(_) => self.finish("cancelled", None),
                    }
                    break;
                }
                Err(RecvTimeoutError::Timeout) => {
                    let now = chrono::Utc::now().timestamp_millis();
                    if Instant::now() >= hard_deadline {
                        self.requests.cancel(&self.id);
                    } else {
                        self.requests.expire(now);
                    }
                    // The core may already have removed the sender for a
                    // concurrent accepted answer; let that message win.
                    if let Some(updated) = self.requests.deadline(&self.id) {
                        deadline_ms = updated;
                    }
                }
                _ => {
                    let expired = Instant::now() >= hard_deadline
                        || chrono::Utc::now().timestamp_millis()
                            >= self.requests.hud_question_deadline(created_ms);
                    self.finish(if expired { "expired" } else { "cancelled" }, None);
                    break;
                }
            }
        }
        self.requests.settle_native(&self.id);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResultArgs {
    request_id: String,
    #[serde(default)]
    wait_ms: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AnswerArgs {
    request_id: String,
    answer: String,
}

impl HudQuestions {
    pub(crate) fn ask(
        &self,
        requests: &Requests,
        session: &str,
        turn: Option<&str>,
        arguments: &Value,
        call_id: &str,
    ) -> Result<Value, String> {
        if session.is_empty() || Uuid::parse_str(call_id).is_err() {
            return Err("缺少可信的调用标识。".into());
        }
        let question = Question::parse(arguments)?;
        let mut entries = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        entries.retain(|_, entry| entry.retained());
        if let Some(old) = entries.values().find(|e| e.call == call_id) {
            if old.session != session || old.turn.as_deref() != turn || old.question != question {
                return Err("调用标识已用于其他追问。".into());
            }
            return Ok(old.read(Duration::ZERO));
        }
        if entries.len() >= MAX_ENTRIES
            || entries
                .values()
                .filter(|e| {
                    e.result
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .is_none()
                })
                .count()
                >= MAX_PENDING
        {
            return Err("HUD 追问已满，请稍后再试。".into());
        }
        let id = format!("hud-mcp-question:{}", Uuid::new_v4());
        let view = question.view(session, turn, &id);
        let created_ms = chrono::Utc::now().timestamp_millis();
        let ticket = requests
            .register_native(id.clone(), view.clone(), created_ms)
            .ok_or("HUD 无法登记这道追问。")?;
        let entry = Arc::new(Entry {
            id: id.clone(),
            session: session.into(),
            turn: turn.map(str::to_owned),
            call: call_id.into(),
            question,
            requests: requests.clone(),
            result: Mutex::new(None),
            changed: Condvar::new(),
        });
        let reader = entry.clone();
        std::thread::Builder::new()
            .name("HUD question reply".into())
            .spawn(move || reader.collect(ticket, view, created_ms))
            .map_err(|error| {
                requests.settle_native(&id);
                error.to_string()
            })?;
        entries.insert(id, entry.clone());
        Ok(entry.read(Duration::ZERO))
    }

    pub(crate) fn result(
        &self,
        session: &str,
        _turn: Option<&str>,
        arguments: &Value,
    ) -> Result<Value, String> {
        let args: ResultArgs =
            serde_json::from_value(arguments.clone()).map_err(|_| "追问查询参数无效。")?;
        if args.wait_ms > 12_000 {
            return Err("单次等待最多 12 秒。".into());
        }
        let entry = self.lookup(&args.request_id, Some(session))?;
        Ok(entry.read(Duration::from_millis(args.wait_ms)))
    }

    fn lookup(&self, id: &str, session: Option<&str>) -> Result<Arc<Entry>, String> {
        let mut entries = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        entries.retain(|_, entry| entry.retained());
        entries
            .get(id)
            .filter(|entry| session.is_none_or(|s| entry.session == s))
            .cloned()
            .ok_or_else(|| UNKNOWN.into())
    }

    pub(crate) fn answer_from_chat(
        &self,
        session: &str,
        arguments: &Value,
    ) -> Result<Value, String> {
        let args: AnswerArgs =
            serde_json::from_value(arguments.clone()).map_err(|_| "聊天答复参数无效。")?;
        let entry = self.lookup(&args.request_id, Some(session))?;
        let value = if entry.question.options.contains(&args.answer) {
            json!({"selected":[args.answer]})
        } else {
            json!({"selected":[],"custom":args.answer})
        };
        entry.submit(&json!({"kind":"answer","answers":{(entry.id.as_str()):value}}))
    }

    pub(crate) fn answer_from_hud(&self, id: &str, decision: &Value) -> Result<Value, String> {
        self.lookup(id, None)?.submit(decision)
    }

    pub(crate) fn close(&self) {
        let mut entries = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        for (_, entry) in entries.drain() {
            entry.requests.settle_native(&entry.id);
        }
    }
}
#[cfg(test)]
#[path = "hud_questions/tests.rs"]
mod tests;
