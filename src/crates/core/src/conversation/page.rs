//! A page of a session's transcript: its messages from the live log, or from
//! the tail of a compressed archive.
use super::*;
use crate::l10n::tr;

mod archive_tail;

pub(super) use archive_tail::archive_tail;

/// A row of a page as the apps read it.
pub(crate) fn row(item: LineItem) -> Value {
    // A call that names no tool shows no name.
    let tool = item.tool.map(|tool| {
        let name = (!tool.name.is_empty()).then_some(tool.name);
        json!({"id":tool.id,"name":name,"arguments":tool.arguments})
    });
    json!({"id":item.id,"parentId":item.parent,"role":item.role.as_str(),"text":item.text,"timestamp":item.timestamp,"toolCallId":item.tool_call_id,"toolCall":tool,"isPrompt":item.is_prompt})
}
// A screenshot can fill the entire 2 MiB window. Look back at most 6 MiB
// more, in blocks, to recover the beginning of that one record. Never
// interpret the middle of a longer record as a standalone JSON message.
const ATTACHMENT_LIMIT: u64 = 8 * 1024 * 1024;
fn tail_boundary(
    file: &mut BufReader<File>,
    cursor: u64,
    end: u64,
    codex: bool,
) -> std::io::Result<u64> {
    use std::io::Read;
    let consumed = Read::take(&mut *file, end - cursor).skip_until(b'\n')? as u64;
    if !codex || consumed != TAIL {
        return Ok(cursor + consumed);
    }
    let mut at = cursor;
    let floor = end.saturating_sub(ATTACHMENT_LIMIT);
    let mut buf = vec![0; 64 * 1024];
    while at > floor {
        let size = (at - floor).min(buf.len() as u64);
        at -= size;
        file.seek(SeekFrom::Start(at))?;
        let block = &mut buf[..size as usize];
        file.read_exact(block)?;
        if let Some(offset) = block.iter().rposition(|b| *b == b'\n') {
            return file.seek(SeekFrom::Start(at + offset as u64 + 1));
        }
    }
    file.seek(SeekFrom::Start(if at == 0 { 0 } else { end }))
}

/// Transcript byte offsets (database sequence numbers for ZCode).
#[derive(Clone, Copy)]
pub(crate) enum PagePosition {
    From(u64),
    Tail,
    Before(u64),
}

pub(crate) fn page(
    path: &Path,
    view: TranscriptView<'_>,
    id: &str,
    position: PagePosition,
    limit: usize,
    archives: &mut compressed::Archives,
    contexts: &mut Contexts,
) -> Result<Value, String> {
    // ZCode keeps every session's messages in one database; a page is a run
    // of them in order (`agents::zcode::conversation`), its cursor a place.
    if view.source == "zcode" {
        return database_page(path, view, id, position, limit);
    }
    if source_db::accepts(path, view.source) {
        return Err(tr!("Message paging is not available for this compact source; usage and calls remain available"));
    }
    let metadata =
        fs::metadata(path).map_err(|_| tr!("The selected session transcript is unavailable"))?;
    let stamp = FileStamp {
        source: "conversation",
        length: metadata.len(),
        modified: metadata.modified().ok(),
    };
    let mut budget = 2 * 1024 * 1024u64;
    let archive = compressed::is_archive(path);
    let before = match position {
        PagePosition::Before(end) => Some(end),
        _ => None,
    };
    let tail = !matches!(position, PagePosition::From(_));
    if tail && archive {
        return archive_tail(path, view, limit, contexts, RECOVER_LIMIT, before);
    }
    let end = before.unwrap_or(metadata.len()).min(metadata.len());
    let cursor = match position {
        PagePosition::From(start) => start,
        _ => end.saturating_sub(TAIL),
    };
    // A page that goes on where this transcript's last page ended keeps its
    // turn; any other page looks back for it once it knows its first line.
    let remembered = (!tail).then(|| contexts.take(path, cursor)).flatten();
    let look_back = remembered.is_none() && !archive;
    let rule = turns::of(view.source);
    let mut context = remembered.unwrap_or_else(|| Context {
        path: path.into(),
        cursor,
        turn_id: None,
        started: None,
    });
    if archive
        && !archives
            .prepare(path, stamp, cursor, &mut budget)
            .map_err(|_| tr!("Could not decode the selected session transcript"))?
    {
        return Ok(
            json!({"messages":[],"messageCursor":cursor,"nextMessageCursor":cursor,"messagesPending":true,"messagesComplete":false}),
        );
    }
    let mut file;
    if archive {
        file = None;
    } else {
        let mut opened =
            File::open(path).map_err(|_| tr!("Could not read the selected session transcript"))?;
        opened
            .seek(SeekFrom::Start(cursor))
            .map_err(|_| "Invalid transcript cursor")?;
        file = Some(BufReader::new(opened));
    }
    let mut position = cursor;
    if tail && cursor > 0 {
        // Archive tails are handled above. The first partial JSON line
        // usually belongs to the preceding window.
        position = tail_boundary(file.as_mut().unwrap(), cursor, end, view.source == "codex")
            .map_err(|_| tr!("Could not read the selected session transcript"))?;
        budget = budget.saturating_sub(position.saturating_sub(cursor));
    }
    let reader: &mut dyn BufRead = if archive {
        archives.reader()
    } else {
        file.as_mut().unwrap()
    };
    // A bounded reader also handles a sparse window ending inside an oversized line.
    let mut reader = std::io::Read::take(reader, if tail { end - position } else { u64::MAX });
    // A Codex chat page can contain only tool traffic. Avoid the 128 MiB
    // turn lookup for every empty window crossed by a backward search.
    // Recover once, just before tagging the first visible message.
    let mut deferred = look_back && position > 0 && tail && view.chat && view.source == "codex";
    if look_back && position > 0 && !deferred {
        context.recover(rule, path, position);
    }
    let mut messages = TailRows::default();
    let mut complete = false;
    let skipped = (tail && cursor > 0 && position > 0).then_some(if position < end {
        position
    } else {
        cursor
    });
    let cursor = cursor.min(position);
    while budget > 0 && (tail || messages.len() < limit) {
        let (bytes, count, ended) = view
            .record(&mut reader)
            .map_err(|_| tr!("Could not read the selected session transcript"))?;
        if count == 0 || !ended {
            complete = true;
            break;
        }
        let start = position;
        position += count;
        budget = budget.saturating_sub(count);
        if bytes.len() > MAX_LINE {
            continue;
        }
        if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
            let items = view.read(&value, start);
            if deferred {
                if items.is_empty() {
                    continue;
                }
                context.recover(rule, path, start);
                deferred = false;
            }
            context.read(rule, &value);
            for item in items {
                let mut entry = view.entry(&value, item);
                context.tag(&mut entry);
                messages.push(start, entry);
            }
            if tail {
                messages.trim(limit, view.chat);
            }
        }
    }
    context.cursor = position;
    if !deferred {
        contexts.keep(context);
    }
    if archive {
        archives.position(position);
        if complete {
            archives.forget(path);
        }
    }
    let (messages, previous) = messages.finish(skipped);
    Ok(
        json!({"messages":messages,"messageCursor":cursor,"nextMessageCursor":(tail||!complete).then_some(position),"endMessageCursor":position,"previousMessageCursor":previous,"messagesTruncatedBefore":previous.is_some(),"messagesPending":false,"messagesComplete":complete}),
    )
}

/// A page of a session whose messages a database holds (ZCode): `cursor` is
/// a message's place, and a tail page is the last `limit` messages.
fn database_page(
    path: &Path,
    view: TranscriptView<'_>,
    id: &str,
    position: PagePosition,
    limit: usize,
) -> Result<Value, String> {
    use agent_hud_agents::zcode::conversation;
    let unreadable = || tr!("Could not read the selected session transcript");
    let database =
        agent_hud_agents::sqlite::ReadOnlyDatabase::open(path).map_err(|_| unreadable())?;
    let read = match position {
        PagePosition::Tail => conversation::last_messages(&database.connection, id, limit),
        PagePosition::Before(end) => {
            conversation::messages_before(&database.connection, id, end, limit)
        }
        PagePosition::From(start) => conversation::messages(&database.connection, id, start, limit),
    }
    .map_err(|_| unreadable())?;
    let tail = !matches!(position, PagePosition::From(_));
    let first = read.lines.first().map_or(read.next, |(place, _)| *place);
    let cursor = match position {
        PagePosition::From(start) => start,
        _ => first,
    };
    let rule = turns::of(view.source);
    let mut context = Context {
        path: path.into(),
        cursor,
        turn_id: None,
        started: None,
    };
    let mut messages = Vec::new();
    for (place, value) in &read.lines {
        context.read(rule, value);
        for item in view.read(value, *place) {
            let mut entry = view.entry(value, item);
            context.tag(&mut entry);
            messages.push(entry);
        }
    }
    let start = if tail { first } else { cursor };
    Ok(json!({
        "messages":messages,
        "messageCursor":start,
        "nextMessageCursor":(tail || !read.complete).then_some(read.next),
        "endMessageCursor":read.next,
        "messagesTruncatedBefore":tail && read.earlier,
        "previousMessageCursor":(tail && read.earlier).then_some(first),
        "messagesPending":false,
        "messagesComplete":read.complete,
    }))
}

/// How much of a transcript's end a tail page reads.
pub(super) const TAIL: u64 = 2 * 1024 * 1024;
