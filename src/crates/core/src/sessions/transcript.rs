use crate::l10n::tr;
use crate::*;
use std::time::SystemTime;

/// One selected chat's last tail. The data stays in memory and the file
/// stamps are checked on every read, independently of the collector's pace.
pub(crate) struct CachedTail {
    source: String,
    id: String,
    limit: usize,
    progress: bool,
    files: Vec<(PathBuf, u64, SystemTime)>,
    page: Value,
}

fn stamp(paths: &[&Path]) -> Option<Vec<(PathBuf, u64, SystemTime)>> {
    paths
        .iter()
        .map(|path| {
            // A live database can change through its WAL while the main file's
            // metadata stays the same. Only ordinary transcript files are cached.
            if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl")
                && !compressed::is_archive(path)
            {
                return None;
            }
            let meta = fs::metadata(path).ok()?;
            Some((path.to_path_buf(), meta.len(), meta.modified().ok()?))
        })
        .collect()
}

impl AgentHudCore {
    pub(super) fn message_page(
        &mut self,
        params: &Value,
        paths: &[&Path],
        source: &str,
        id: &str,
        selected: &Path,
        chat: bool,
    ) -> Result<Value, String> {
        let cursor = params
            .get("messageCursor")
            .map(|v| {
                v.as_u64()
                    .ok_or("messageCursor must be a nonnegative byte offset")
            })
            .transpose()?
            .unwrap_or(0);
        let limit = params
            .get("messageLimit")
            .map(|v| {
                v.as_u64()
                    .filter(|n| *n > 0)
                    .ok_or("messageLimit must be positive")
            })
            .transpose()?
            .unwrap_or(100)
            .min(200) as usize;
        let before = match &params["messageBefore"] {
            Value::Null => None,
            value => Some(
                value
                    .as_u64()
                    .ok_or("messageBefore must be a nonnegative cursor")?,
            ),
        };
        let tail = before.is_none() && params["messageTail"] == true;
        let position = match before {
            Some(end) => conversation::PagePosition::Before(end),
            None if tail => conversation::PagePosition::Tail,
            None => conversation::PagePosition::From(cursor),
        };
        if self.demo {
            return Ok(demo::ChatHistory::page(
                self.demo_chat.get(selected),
                chat,
                position,
                limit,
            ));
        }
        let progress = chat && source == "codex" && params["includeProgress"] == true;
        let files = if chat && tail { stamp(paths) } else { None };
        if let (Some(files), Some(saved)) = (&files, &self.chat_tail) {
            if saved.source == source
                && saved.id == id
                && saved.limit == limit
                && saved.progress == progress
                && &saved.files == files
            {
                return Ok(saved.page.clone());
            }
        }
        let mut page = match conversation::segmented_page(
            paths,
            conversation::TranscriptView::new(source, chat).with_progress(progress),
            id,
            position,
            limit,
            &mut self.conversations,
            &mut self.conversation_context,
        ) {
            Ok(page) => page,
            Err(error) => return Ok(json!({"messages":[], "messageNotice":error})),
        };
        if source == agent_hud_agents::qoder::QODER.id
            && agent_hud_agents::qoder::events::session_id(selected).is_some()
        {
            page["messageNotice"] = json!(tr!(
                "Qoder's runtime log contains prompt previews but no reply text."
            ));
        }
        if chat {
            if let Some(files) =
                files.filter(|_| page["messagesPending"] != true && page["messageNotice"].is_null())
            {
                self.chat_tail = Some(CachedTail {
                    source: source.into(),
                    id: id.into(),
                    limit,
                    progress,
                    files,
                    page: page.clone(),
                });
            }
        }
        Ok(page)
    }
}
