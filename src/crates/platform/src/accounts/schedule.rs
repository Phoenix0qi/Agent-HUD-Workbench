//! When each provider's next reading is due.
use super::{date_ms, Control, Entry};
use agent_hud_agents::account::Provider;
use std::time::{Duration, Instant};

pub(super) const MOST_BACKOFF: Duration = Duration::from_secs(15 * 60);
const CALLBACK_SPACING: Duration = Duration::from_secs(60);
const MANUAL_SPACING: Duration = Duration::from_secs(3);
const FINISH_SPACING: Duration = Duration::from_secs(10);
const SETTLE_MS: i64 = 3_000;

fn backoff(failures: u32) -> Duration {
    Duration::from_secs(60)
        .saturating_mul(1u32 << failures.saturating_sub(1).min(10))
        .min(MOST_BACKOFF)
}

/// An explicit refresh, an agent callback, a turn ending, and normal polling
/// have different cadences. All of them respect the provider's Retry-After.
pub(super) fn due_after(facts: &Provider, entry: &Entry, state: &Control) -> Duration {
    if entry.restored {
        return Duration::ZERO;
    }
    let elapsed = entry.attempted.elapsed();
    let asked = entry.retry_at.map_or(Duration::ZERO, |at| {
        at.saturating_duration_since(Instant::now())
    });
    if state.manual.contains(facts.id) {
        return MANUAL_SPACING.saturating_sub(elapsed).max(asked);
    }
    let forced = state.force.contains(facts.id);
    if entry.failures > 0 {
        let retry = if forced {
            CALLBACK_SPACING
        } else {
            backoff(entry.failures)
        };
        return retry.saturating_sub(elapsed).max(asked);
    }
    let sources = facts.sources();
    let running = sources.iter().any(|source| state.running.contains(*source));
    let interval =
        if running && (!entry.reading.quotas.is_empty() || !entry.reading.billing.is_empty()) {
            45 + entry.spread / 4
        } else if running {
            120 + entry.spread
        } else {
            180 + entry.spread
        };
    let now = chrono::Utc::now().timestamp_millis();
    let mut pause = Duration::from_secs(interval).saturating_sub(elapsed);
    if forced {
        pause = pause.min(CALLBACK_SPACING.saturating_sub(elapsed));
    }
    for reset in entry
        .reading
        .quotas
        .iter()
        .filter_map(|row| row["resetAt"].as_str().and_then(date_ms))
        .filter(|reset| *reset > entry.attempted_ms)
    {
        let reset_wait =
            Duration::from_millis((reset + entry.spread as i64 * 1000 - now).max(0) as u64);
        pause = pause.min(reset_wait.max(CALLBACK_SPACING.saturating_sub(elapsed)));
    }
    // If a read started just before the vendor had time to post the last
    // call, including one still in flight as the turn ends, read once more.
    if let Some(settled) = sources
        .iter()
        .filter_map(|source| state.finished.get(*source))
        .max()
        .map(|at| at.saturating_add(SETTLE_MS))
        .filter(|settled| *settled > entry.attempted_ms)
    {
        let after = Duration::from_millis((settled - now).max(0) as u64);
        pause = pause.min(after.max(FINISH_SPACING.saturating_sub(elapsed)));
    }
    pause.max(asked)
}
