//! A tail page of a compressed transcript, read by decoding it from its start.
use super::*;
use crate::l10n::tr;

/// A tail page of a compressed transcript (every DeepSeek Harness log, a
/// cold Codex rollout): the page a plain transcript of the same text gives.
/// Compressed text has no seek, so it is decoded once from its start; the
/// lines before the last `TAIL` bytes are only looked at for the turn they
/// leave open. Text longer than the tail plus `reach`, as far back as a
/// plain tail looks for its turn, is not read: each look decodes it all.
pub(in crate::conversation) fn archive_tail(
    path: &Path,
    view: TranscriptView<'_>,
    limit: usize,
    contexts: &mut Contexts,
    reach: u64,
    before: Option<u64>,
) -> Result<Value, String> {
    let undecodable = || tr!("Could not decode the selected session transcript");
    let file =
        File::open(path).map_err(|_| tr!("Could not read the selected session transcript"))?;
    let mut decoder = zstd::stream::read::Decoder::new(file).map_err(|_| undecodable())?;
    decoder.window_log_max(27).map_err(|_| undecodable())?; // As `Archives` reads.
    let mut reader = BufReader::with_capacity(
        64 * 1024,
        std::io::Read::take(decoder, before.unwrap_or(u64::MAX)),
    );
    let rule = turns::of(view.source);
    // The turn open before the first line kept, and the lines that may yet
    // fall within the tail, each with where it starts.
    let mut context = Context {
        path: path.into(),
        ..Context::default()
    };
    let mut kept = VecDeque::<(u64, Vec<u8>)>::new();
    let pass = |context: &mut Context, bytes: &[u8]| {
        if bytes.len() <= MAX_LINE && (rule.may_name)(bytes) {
            if let Ok(value) = serde_json::from_slice::<Value>(bytes) {
                context.read(rule, &value);
            }
        }
    };
    let mut position = 0;
    let mut length = 0;
    let mut attachment = None;
    loop {
        let (bytes, count, ended) = match view.record(&mut reader) {
            Ok(read) => read,
            // A frame still being written: the text ends where it begins.
            Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(_) => return Err(undecodable()),
        };
        length = position + count;
        if count == 0 || !ended {
            break;
        }
        if length > reach + TAIL {
            return Err(tr!(
                "The selected session's compressed transcript is too long to page from its end"
            ));
        }
        // A recovered image caption may occupy the entire byte window.
        // Keep it only while this is the last complete record.
        attachment = (view.source == "codex"
            && (TAIL..=ATTACHMENT_LIMIT).contains(&count)
            && bytes.len() <= MAX_LINE)
            .then_some(position);
        kept.push_back((position, bytes));
        position = length;
        // A line that starts a whole tail before what is read so far lies
        // before the tail.
        while kept
            .front()
            .is_some_and(|(start, _)| start + TAIL < position && Some(*start) != attachment)
        {
            let (_, bytes) = kept.pop_front().unwrap();
            pass(&mut context, &bytes);
        }
    }
    // A plain tail starts `TAIL` before the end, after the line holding that
    // byte.
    let cursor = length.saturating_sub(TAIL);
    while cursor > 0
        && kept
            .front()
            .is_some_and(|(start, _)| *start <= cursor && Some(*start) != attachment)
    {
        let (_, bytes) = kept.pop_front().unwrap();
        pass(&mut context, &bytes);
    }
    let mut messages = TailRows::default();
    let skipped = (cursor > 0)
        .then_some(kept.front().map_or(cursor, |(at, _)| *at))
        .filter(|at| *at > 0);
    let cursor = attachment.unwrap_or(cursor);
    for (start, bytes) in kept {
        if bytes.len() > MAX_LINE {
            continue;
        }
        if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
            context.read(rule, &value);
            for item in view.read(&value, start) {
                let mut entry = view.entry(&value, item);
                context.tag(&mut entry);
                messages.push(start, entry);
            }
            messages.trim(limit, view.chat);
        }
    }
    context.cursor = position;
    contexts.keep(context);
    let (messages, previous) = messages.finish(skipped);
    Ok(
        json!({"messages":messages,"messageCursor":cursor,"nextMessageCursor":position,"endMessageCursor":position,"previousMessageCursor":previous,"messagesTruncatedBefore":previous.is_some(),"messagesPending":false,"messagesComplete":true}),
    )
}
