use super::*;
use agent_hud_agents::transcript::items::{Items, LineKind, LineRole};

/// Use the same client decoder in both windows. Apply the chat filter
/// before a page is limited so that tool chatter cannot displace an answer.
#[derive(Clone, Copy)]
pub(crate) struct TranscriptView<'a> {
    pub source: &'a str,
    reader: &'static Items,
    pub(super) chat: bool,
    progress: bool,
}

impl<'a> TranscriptView<'a> {
    pub(crate) fn new(source: &'a str, chat: bool) -> Self {
        Self {
            source,
            reader: items::of(source),
            chat,
            progress: false,
        }
    }

    pub(crate) fn with_progress(mut self, enabled: bool) -> Self {
        self.progress = enabled && self.chat && self.source == "codex";
        self
    }

    // Public progress must be a user-facing assistant text message. Never
    // surface reasoning records, tool messages, or their arguments here.
    fn is_progress(&self, value: &Value) -> bool {
        if !self.progress || value["type"] != "response_item" {
            return false;
        }
        let msg = &value["payload"];
        msg["type"] == "message"
            && msg["role"] == "assistant"
            && msg["phase"] == "commentary"
            && (msg["channel"].is_null() || msg["channel"] == "commentary")
            && (msg["recipient"].is_null() || msg["recipient"] == "all")
            && msg["content"].as_array().is_some_and(|parts| {
                !parts.is_empty() && parts.iter().all(|p| p["type"] == "output_text")
            })
    }

    pub(super) fn entry(&self, value: &Value, item: LineItem) -> Value {
        let mut entry = row(item);
        if self.is_progress(value) {
            entry["progress"] = Value::Bool(true);
        }
        entry
    }

    /// Only the short text fields of a user message with an inline image
    /// can be recovered from an oversized Codex record. The normal chat
    /// filter still checks the role, metadata and public text afterwards.
    pub(super) fn record(
        &self,
        reader: &mut impl BufRead,
    ) -> std::io::Result<(Vec<u8>, u64, bool)> {
        if self.source != "codex" {
            return line(reader);
        }
        let (bytes, reduced, count, ended) =
            crate::ingestion::line_with_string_limit(reader, 64 * 1024)?;
        if let Some(small) = reduced.filter(|data| data.len() <= MAX_LINE) {
            if let Ok(value) = serde_json::from_slice::<Value>(&small) {
                let payload = &value["payload"];
                if value["type"] == "response_item"
                    && payload["type"] == "message"
                    && payload["role"] == "user"
                    && payload["content"].as_array().is_some_and(|parts| {
                        parts.iter().any(|part| part["type"] == "input_image")
                            && parts.iter().any(|part| {
                                part["type"] == "input_text"
                                    && part["text"].as_str().is_some_and(|s| !s.is_empty())
                            })
                    })
                {
                    return Ok((small, count, ended));
                }
            }
        }
        Ok((bytes, count, ended))
    }

    pub(crate) fn read(&self, value: &Value, offset: u64) -> Vec<LineItem> {
        // The general decoder also clones tool output for the inspector.
        // A chat never displays those payloads, even in progress mode.
        if self.chat
            && self.source == "codex"
            && value["type"] == "response_item"
            && value["payload"]["type"] != "message"
        {
            return public_chat::display_message(value, offset)
                .map(|card| (self.reader.read)(&card, offset))
                .unwrap_or_default();
        }
        let mut rows = (self.reader.read)(value, offset);
        if self.chat {
            rows.retain(|item| self.visible_in_chat(value, item));
            if self.source == "codex" {
                for row in rows.iter_mut().filter(|row| row.is_prompt) {
                    if let Some(answer) = row.text.as_deref().and_then(public_chat::display_reply) {
                        row.text = Some(answer);
                    }
                }
            }
        }
        rows
    }

    pub(crate) fn visible_in_chat(&self, value: &Value, item: &LineItem) -> bool {
        if item.kind != LineKind::Text
            || !item.text.as_deref().is_some_and(|s| !s.trim().is_empty())
        {
            return false;
        }
        if item.is_prompt {
            return true;
        }
        if item.role != LineRole::Assistant {
            return false;
        }
        if self.source == "codex" {
            if self.is_progress(value) {
                return true;
            }
            let message = value.get("payload").unwrap_or(value);
            // Rollouts before phases were introduced have no phase or channel.
            return matches!(message["phase"].as_str(), None | Some("final_answer"))
                && matches!(message["channel"].as_str(), None | Some("final"));
        }
        true
    }
}
