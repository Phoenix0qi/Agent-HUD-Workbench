//! The sample's visible chat rows, from the same in-memory transcript fed to ingestion.
use crate::conversation;
use agent_hud_agents::transcript::turns;
use serde_json::{json, Value};
use std::collections::VecDeque;

#[derive(Default)]
pub(crate) struct ChatHistory {
    first: u64,
    first_chat: u64,
    rows: VecDeque<(Value, bool)>,
    context: conversation::Context,
}

impl ChatHistory {
    pub(super) fn append(&mut self, source: &str, mut offset: u64, lines: &str) {
        let view = conversation::TranscriptView::new(source, false);
        let turns = turns::of(source);
        for line in lines.split_inclusive('\n') {
            if let Ok(value) = serde_json::from_str(line) {
                self.context.read(turns, &value);
                for item in view.read(&value, offset) {
                    let chat = view.visible_in_chat(&value, &item);
                    let mut row = conversation::row(item);
                    self.context.tag(&mut row);
                    self.rows.push_back((row, chat));
                    if self.rows.len() > 1024 {
                        if let Some((_, was_chat)) = self.rows.pop_front() {
                            self.first += 1;
                            self.first_chat += u64::from(was_chat);
                        }
                    }
                }
            }
            offset += line.len() as u64;
        }
    }

    pub(crate) fn page(
        history: Option<&Self>,
        chat: bool,
        position: conversation::PagePosition,
        limit: usize,
    ) -> Value {
        let empty = Self::default();
        let history = history.unwrap_or(&empty);
        let first = if chat {
            history.first_chat
        } else {
            history.first
        };
        let visible: Vec<&Value> = history
            .rows
            .iter()
            .filter(|(_, is_chat)| !chat || *is_chat)
            .map(|(row, _)| row)
            .collect();
        let end = first + visible.len() as u64;
        use conversation::PagePosition;
        let stop = match position {
            PagePosition::Before(end_at) => end_at.clamp(first, end),
            _ => end,
        };
        let start = match position {
            PagePosition::From(cursor) => cursor.clamp(first, end),
            _ => stop.saturating_sub(limit as u64).max(first),
        };
        let earlier = !matches!(position, PagePosition::From(_)) && start > first;
        let rows = visible
            .into_iter()
            .skip((start - first) as usize)
            .take(limit.min((stop - start) as usize))
            .collect::<Vec<_>>();
        let next = start + rows.len() as u64;
        json!({"messages":rows,"messageCursor":start,"nextMessageCursor":(next < end).then_some(next),
               "previousMessageCursor":earlier.then_some(start),"messagesTruncatedBefore":earlier,"messagesPending":false,
               "messagesComplete":next == end})
    }
}
