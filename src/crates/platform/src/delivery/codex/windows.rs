//! Codex on Windows: the desktop app's owner pipe, and Codex's queue through
//! a short-lived app-server. Windows has no shared CLI daemon, so a thread
//! only a terminal CLI holds takes no message here, and nothing is
//! interrupted.
use super::*;

/// Prefer an idle Desktop owner over the fallback CLI queue for native replies.
pub const NATIVE_IDLE_REPLY: bool = true;
/// Whether queueing a HUD follow-up may also navigate the desktop app.
pub const HUD_QUEUE_WAKES_DESKTOP: bool = false;

/// Agent HUD sends to Codex on this host.
pub(crate) const SUPPORTED: bool = true;
/// A new thread's first message goes through Codex's queue here, which the
/// app that opens the thread runs in its own model: none can be named.
pub(crate) const MODEL_AT_START: bool = false;
/// What a send may ask for: start and steer through the desktop app, and
/// Codex's queue. Interrupt is not offered.
pub(crate) const OPERATIONS: &[Operation] = &[
    Operation::Automatic,
    Operation::Start,
    Operation::Steer,
    Operation::Enqueue,
];

pub(super) fn deliver(
    data: &Path,
    target: &SessionTarget,
    request: &SendRequest,
    timeout: Duration,
    queue: Option<&QueueRoute>,
) -> Result<Receipt> {
    deliver_with_policy(data, target, request, timeout, queue, false)
}

/// Windows Desktop versions without owner discovery can still take an
/// addition in the thread's queue. Never fall through after a write or an
/// ambiguous IPC error. Explicit MCP steering remains strict.
pub(super) fn follow_up(
    data: &Path,
    target: &SessionTarget,
    request: &SendRequest,
    timeout: Duration,
    queue: Option<&QueueRoute>,
) -> Result<Receipt> {
    deliver_with_policy(data, target, request, timeout, queue, true)
}

fn deliver_with_policy(
    data: &Path,
    target: &SessionTarget,
    request: &SendRequest,
    timeout: Duration,
    queue: Option<&QueueRoute>,
    hud_reply: bool,
) -> Result<Receipt> {
    let thread = target
        .thread_id
        .as_deref()
        .filter(|thread| valid_uuid(thread))
        .ok_or_else(|| Failure::InvalidInput("Codex thread identity".into()))?;
    if request.operation != Operation::Enqueue {
        if let Some(receipt) = super::desktop::deliver(data, target, request, thread, timeout)? {
            return Ok(receipt);
        }
        if !hud_reply
            || !matches!(request.operation, Operation::Steer | Operation::Automatic)
            || request.expected_turn_id.is_some()
        {
            return Err(Failure::Unavailable(
                "No active Codex Desktop owner; Windows CLI owner control is unavailable".into(),
            ));
        }
    }
    let route = queue.ok_or_else(|| Failure::Unavailable("Codex executable".into()))?;
    let message_id = format!("agent-hud:{}", request.request_id);
    enqueue_stdio(route, data, thread, &request.text, &message_id, timeout)?;
    Ok(Receipt {
        provider: Provider::Codex,
        session_id: target.session_id.clone(),
        thread_id: target.thread_id.clone(),
        request_id: request.request_id.clone(),
        client_request_id: message_id,
        turn_id: None,
        owner_client_id: None,
        state: DeliveryState::Queued,
        at_ms: millis(SystemTime::now()),
        reason: queue_status(data, thread, hud_reply, || {
            super::queued_reason(data, thread, &route.applications)
        }),
    })
}

// The wake URI also navigates the user's desktop. Never launch it as
// a side effect of sending from the HUD, even when a thread is closed.
fn queue_status(
    data: &Path,
    thread: &str,
    hud_reply: bool,
    wake: impl FnOnce() -> Option<String>,
) -> Option<String> {
    if hud_reply && !HUD_QUEUE_WAKES_DESKTOP {
        (!thread_open(data, thread)).then(|| "Queued until Codex opens the thread".into())
    } else {
        wake()
    }
}

#[test]
fn hud_queue_never_wakes_the_desktop() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let thread = "ca8b44d1-8a32-454f-842e-03acd5707c08";
    let status = || {
        queue_status(data, thread, true, || {
            panic!("unexpected foreground handoff")
        })
    };
    assert_eq!(
        status().as_deref(),
        Some("Queued until Codex opens the thread")
    );
    let locks = data.join("thread-writer-locks");
    std::fs::create_dir_all(&locks).unwrap();
    let held = std::fs::File::create(locks.join(format!("{thread}.lock"))).unwrap();
    held.lock().unwrap();
    assert_eq!(status(), None);
    drop(held);
    assert_eq!(
        queue_status(data, thread, false, || Some("other sender".into())).as_deref(),
        Some("other sender")
    );
}

/// Windows has no shared CLI daemon to start a thread in: the caller starts
/// it through a short-lived app-server, with or without the desktop app.
pub(crate) fn start_in_daemon(
    _data: &Path,
    _folder: &Path,
    _request: &StartRequest,
    _message_id: &str,
    _timeout: Duration,
) -> Option<Result<StartReceipt>> {
    None
}

/// Queues a new thread's first message through a short-lived app-server.
pub(crate) fn queue_created(
    route: &QueueRoute,
    data: &Path,
    thread: &str,
    text: &str,
    message_id: &str,
    timeout: Duration,
) -> Result<()> {
    enqueue_stdio(route, data, thread, text, message_id, timeout)
}
