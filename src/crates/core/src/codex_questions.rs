//! Read the current Desktop turn's accepted asynchronous questions. The
//! platform supplies an indexed, user-owned rollout inside Codex's sessions
//! folder. Only the in-memory cursor holds a question after this pass.
use crate::{conversation::turn_start_before, ingestion::line};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom},
    path::Path,
    time::SystemTime,
};

const TOOL: &str = "request_user_input_async";
const OPEN: &str = "<send_user_message_question_reply>";
const CLOSE: &str = "</send_user_message_question_reply>";
mod forms;
mod prefix;
pub use prefix::Prefix;
pub mod receipt;

/// Check only complete records appended after an explicitly submitted answer.
pub fn confirmed_since(
    file: &mut File,
    offset: &mut u64,
    turn: &str,
    expected: &[(&str, &str, &str)],
) -> std::io::Result<bool> {
    let end = file.metadata()?.len();
    if end <= *offset {
        return Ok(false);
    }
    file.seek(SeekFrom::Start(*offset))?;
    let mut reader = BufReader::new(file.take(end - *offset));
    loop {
        let (raw, consumed, complete) = line(&mut reader)?;
        if !complete {
            return Ok(false);
        }
        *offset += consumed;
        if serde_json::from_slice(&raw)
            .is_ok_and(|record| receipt::confirms_all(&record, turn, expected))
        {
            return Ok(true);
        }
    }
}

#[cfg(test)]
#[path = "codex_questions_tests.rs"]
mod tests;

#[derive(Default)]
pub struct Rollout {
    index: prefix::Index,
    offset: u64,
    stamp: Option<(u64, SystemTime)>,
    session: String,
    turn: String,
    active: bool,
    questions: BTreeMap<String, Question>,
}
struct Question {
    prefix: Option<Prefix>,
    call: String,
    index: usize,
    total: usize,
    accepted: bool,
    title: String,
    labels: Vec<String>,
    at: String,
}
impl Rollout {
    pub fn refresh(&mut self, path: &Path, session: &str, turn: &str) -> Option<()> {
        self.refresh_from(path, session, turn, None)
    }
    pub fn refresh_from(
        &mut self,
        path: &Path,
        session: &str,
        turn: &str,
        checkpoint: Option<&Prefix>,
    ) -> Option<()> {
        let mut file = File::open(path).ok()?;
        let meta = file.metadata().ok()?;
        let stamp = (meta.len(), meta.modified().ok()?);
        if self.stamp == Some(stamp) && self.turn == turn && self.session == session {
            return Some(());
        }
        let reset = self.session != session
            || self.turn != turn
            || self.stamp.is_none_or(|(len, _)| stamp.0 <= len);
        if reset {
            *self = Self::default();
            let (header, _, complete) = line(&mut BufReader::new(&mut file)).ok()?;
            let header: Value = serde_json::from_slice(&header).ok()?;
            let meta = &header["payload"];
            if !complete
                || header["type"] != "session_meta"
                || meta["id"] != session
                || agent_hud_agents::naming::clients::codex_client(
                    meta["source"].as_str(),
                    meta["originator"].as_str(),
                )
                .as_deref()
                    != Some("Desktop")
            {
                return None;
            }
            self.turn = turn.to_owned();
            self.session = session.to_owned();
            if let Some(mark) = checkpoint {
                self.resume(&mut file, mark)?;
            } else {
                self.offset = turn_start_before("codex", path, stamp.0).unwrap_or(0);
                self.index.start = self.offset;
            }
        }
        file.seek(SeekFrom::Start(self.offset)).ok()?;
        let mut reader = BufReader::new(file);
        while self.offset < stamp.0 {
            let (raw, consumed, complete) = line(&mut reader).ok()?;
            if !complete {
                break;
            }
            if let Ok(record) = serde_json::from_slice::<Value>(&raw) {
                self.record(&record);
            }
            self.add_line(path, &raw, consumed)?;
            self.offset += consumed;
        }
        self.stamp = Some(stamp);
        Some(())
    }

    fn record(&mut self, record: &Value) {
        let p = &record["payload"];
        if record["type"] == "event_msg" {
            let kind = p["type"].as_str();
            if kind == Some("task_started") {
                let this_turn = p["turn_id"] == self.turn;
                if !this_turn || !self.active {
                    self.questions.clear();
                }
                self.active = this_turn;
            } else if matches!(kind, Some("task_complete" | "turn_aborted"))
                && p["turn_id"] == self.turn
            {
                self.questions.clear();
                self.active = false;
            }
            return;
        }
        if !self.active
            || record["type"] != "response_item"
            || p.pointer("/internal_chat_message_metadata_passthrough/turn_id")
                .is_some_and(|id| id != &self.turn)
        {
            return;
        }
        match p["type"].as_str() {
            Some("function_call") if p["name"] == TOOL => self.ask(p, &record["timestamp"]),
            Some("function_call_output") => {
                let accepted = p["output"]
                    .as_str()
                    .and_then(|s| serde_json::from_str::<Value>(s).ok())
                    .is_some_and(|output| output["accepted"] == true);
                if let Some(call) = p["call_id"].as_str() {
                    self.questions.retain(|_, q| {
                        if q.call != call {
                            return true;
                        }
                        q.accepted = accepted;
                        accepted
                    });
                }
            }
            Some("message") if p["role"] == "user" => self.answered(&p["content"]),
            _ => {}
        }
    }
    fn ask(&mut self, p: &Value, at: &Value) {
        let Some(call) = p["call_id"].as_str().filter(|id| !id.is_empty()) else {
            return;
        };
        let Some(args) = p["arguments"]
            .as_str()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
        else {
            return;
        };
        let Some(questions) = args["questions"].as_array() else {
            return;
        };
        let prefix = (self.offset > self.index.start).then(|| self.prefix());
        for (i, q) in questions.iter().enumerate() {
            let Some(title) = q["title"].as_str().filter(|s| !s.trim().is_empty()) else {
                continue;
            };
            let labels = if q["options"].is_null() {
                Vec::new()
            } else {
                let Some(labels) = q["options"].as_array().and_then(|a| {
                    a.iter()
                        .map(|v| v.as_str().map(str::to_owned))
                        .collect::<Option<Vec<_>>>()
                }) else {
                    continue;
                };
                labels
            };
            let key = json!([TOOL, call, i]).to_string();
            self.questions.entry(key).or_insert_with(|| Question {
                prefix: prefix.clone(),
                call: call.into(),
                index: i,
                total: questions.len(),
                accepted: false,
                title: title.into(),
                labels,
                at: at.as_str().unwrap_or_default().into(),
            });
        }
    }
    fn answered(&mut self, content: &Value) {
        for part in content
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| p["type"] == "input_text")
        {
            let Some(body) = part["text"]
                .as_str()
                .map(str::trim)
                .and_then(|s| s.strip_prefix(OPEN))
                .and_then(|s| s.strip_suffix(CLOSE))
            else {
                continue;
            };
            let replies = match serde_json::from_str::<Value>(body) {
                Ok(Value::Array(rows)) => rows,
                Ok(row @ Value::Object(_)) => vec![row],
                _ => continue,
            };
            for reply in replies {
                if let Some(key) = reply["questionItemId"].as_str().filter(|key| {
                    self.questions.get(*key).is_some_and(|q| {
                        reply["question"] == q.title && reply["answer"].is_string()
                    })
                }) {
                    self.questions.remove(key);
                }
            }
        }
    }
    pub fn cards(&self, session: &str) -> impl Iterator<Item = (String, Value)> + '_ {
        let session = session.to_owned();
        self.questions.iter().filter(|(_, q)| q.accepted).map(move |(key, q)| {
                let id = format!("codex-rollout-question:{session}:{}:{key}", self.turn);
            (id, json!({"source":"codex","client":"codex-desktop","vendor":"Codex","sessionId":session,"title":q.title,"summary":q.title,"toolName":TOOL,"kind":"question","input":"","createdAt":q.at,"allowsAlways":false,"answersQuestion":false,"answerFix":"openCodexQuestion","questions":[{"id":key,"answerKey":key,"question":q.title,"header":null,"options":q.labels.iter().map(|label|json!({"label":label,"description":null})).collect::<Vec<_>>(),"multiSelect":false}]}))
        })
    }
}
