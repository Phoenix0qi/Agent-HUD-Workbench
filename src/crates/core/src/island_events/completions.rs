//! A parent can finish a turn while a child is still working or before the
//! next collection notices that another turn has started.
use super::{date, iso, json, HashMap, LiveLog, Tracker, Value};
use agent_hud_agents::transcript::live::Turn;
use std::collections::hash_map::Entry;

struct Reply<'a> {
    session: &'a Value,
    turn: String,
    at: i64,
    started: Option<i64>,
    message: Option<&'a str>,
}

fn turn_id(turn: &Turn) -> String {
    turn.id
        .clone()
        .unwrap_or_else(|| format!("completed-{}", turn.observed))
}

fn words(message: Option<&str>) -> Option<&str> {
    message.filter(|s| !s.trim().is_empty())
}

impl Tracker {
    /// Capture native terminal events before the compact presentation head
    /// drops all but the latest turn. Hook-driven clients use their own IDs.
    pub(crate) fn note_replies(&mut self, source: &str, session: &str, log: &LiveLog) {
        if !matches!(source, "codex" | "deepseek")
            || log.is_subagent
            || log.is_internal
            || log.parent_id.is_some()
        {
            return;
        }
        for turn in &log.turns {
            if turn.running
                || turn.observed <= self.started
                || turn.outcome.as_deref() != Some("completed")
            {
                continue;
            }
            let key = format!("{source}:{session}:{}", turn_id(turn));
            if self.seen.get(&key).is_some_and(|(_, has_words)| {
                *has_words || words(turn.message.as_deref()).is_none()
            }) {
                continue;
            }
            let pending = self
                .replies
                .entry((source.into(), session.into()))
                .or_default();
            if let Some(old) = pending.iter_mut().find(|old| {
                old.id == turn.id && (turn.id.is_some() || old.observed == turn.observed)
            }) {
                if words(old.message.as_deref()).is_none() {
                    old.message.clone_from(&turn.message);
                }
            } else {
                pending.push(turn.clone());
            }
        }
    }

    pub(super) fn completions(&mut self, sessions: &[Value], now: i64) {
        self.seen.retain(|_, (at, _)| *at >= now - 31 * 86_400_000);
        let pending = std::mem::take(&mut self.replies);
        let mut candidates = HashMap::new();
        for session in sessions {
            if session["parentId"].is_string() {
                continue;
            }
            let Some((source, id)) = session["source"].as_str().zip(session["id"].as_str()) else {
                continue;
            };
            let mut add = |turn: String, at, started, message| {
                if at <= self.started || at > now {
                    return;
                }
                let key = format!("{source}:{id}:{turn}");
                let message = words(message);
                if self
                    .seen
                    .get(&key)
                    .is_some_and(|(_, has_words)| *has_words || message.is_none())
                {
                    return;
                }
                match candidates.entry(key) {
                    Entry::Vacant(slot) => {
                        slot.insert(Reply {
                            session,
                            turn,
                            at,
                            started,
                            message,
                        });
                    }
                    Entry::Occupied(mut slot) => {
                        let reply = slot.get_mut();
                        if reply.message.is_none() {
                            reply.message = message;
                        }
                    }
                }
            };
            let facts = &session["liveFacts"];
            if facts["outcome"] == "completed" {
                if let Some((at, turn)) = date(&facts["endedAt"]).zip(facts["turnId"].as_str()) {
                    add(
                        turn.to_owned(),
                        at,
                        date(&facts["turnStartedAt"]),
                        facts["message"].as_str(),
                    );
                }
            }
            if let Some(turns) = pending.get(&(source.to_owned(), id.to_owned())) {
                for turn in turns {
                    add(
                        turn_id(turn),
                        turn.observed,
                        turn.started,
                        turn.message.as_deref(),
                    );
                }
            }
        }
        let mut replies: Vec<_> = candidates.into_iter().collect();
        replies.sort_by(|(ka, a), (kb, b)| a.at.cmp(&b.at).then_with(|| ka.cmp(kb)));
        for (key, reply) in replies {
            let session = reply.session;
            if self
                .seen
                .insert(key.clone(), (reply.at, reply.message.is_some()))
                .is_some()
            {
                // The same completion may acquire its final words on a later
                // read. Enrich the existing item without replaying its alert.
                if let Some(event) = self.events.iter_mut().rev().find(|e| {
                    e["kind"] == "completion"
                        && e["source"] == session["source"]
                        && e["sessionId"] == session["id"]
                        && e["turnId"] == reply.turn
                }) {
                    event["message"] = json!(reply.message);
                }
                continue;
            }
            self.push(&key, json!({
                "kind":"completion", "at":iso(reply.at), "startedAt":reply.started.map(iso),
                "source":session["source"], "sessionId":session["id"], "turnId":reply.turn,
                "title":session["title"], "model":session["model"], "message":reply.message,
                "navigationTarget":session["navigationTarget"], "cwd":session["cwd"], "logPath":session["logPath"],
            }));
        }
    }
}
