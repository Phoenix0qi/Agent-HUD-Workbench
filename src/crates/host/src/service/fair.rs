//! The lock around the Backend. The collector takes it for every pass and
//! request, sometimes one straight after another for minutes. A plain mutex
//! lets the thread that just released it take it again before a waiting one
//! wakes, so a window's request or the product's worker could wait as long as
//! the collector stayed busy (a panel button answered nothing for over 10 s,
//! 2026-11-28). Here the collector takes its turn only when nobody waits.
//!
//! Nor does it take a turn the moment another holder lets go: the product's
//! worker reads every session's detail one after another after a launch, and
//! a Settings window opening asks several things in a row. With a turn of
//! the collector, seconds long while its data is cold, between each two of
//! them, the worker's first pass took minutes and Settings did not open
//! (2026-12-07). The collector waits `GRACE` after another holder lets go,
//! and never longer than `PATIENCE` in all.
use std::ops::{Deref, DerefMut};
use std::sync::{
    atomic::{AtomicU64, AtomicUsize, Ordering},
    LockResult, Mutex, MutexGuard, PoisonError, TryLockError,
};
use std::time::{Duration, Instant};

/// How long the collector leaves the lock to whoever just held it.
const GRACE: Duration = Duration::from_millis(150);
/// The longest the collector waits for its turn while nobody else holds it.
const PATIENCE: Duration = Duration::from_secs(5);

pub(crate) struct Fair<T> {
    inner: Mutex<T>,
    waiting: AtomicUsize,
    /// When someone other than the collector last let go, in milliseconds
    /// after `started`; 0 while nobody has.
    released: AtomicU64,
    started: Instant,
}

/// The lock held by someone other than the collector: letting go of it
/// starts the collector's grace.
pub(crate) struct Held<'a, T> {
    guard: MutexGuard<'a, T>,
    fair: &'a Fair<T>,
}
impl<T> Deref for Held<'_, T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.guard
    }
}
impl<T> DerefMut for Held<'_, T> {
    fn deref_mut(&mut self) -> &mut T {
        &mut self.guard
    }
}
impl<T> Drop for Held<'_, T> {
    fn drop(&mut self) {
        let now = self.fair.now_ms().max(1);
        self.fair.released.store(now, Ordering::Release);
    }
}

impl<T> Fair<T> {
    pub(crate) fn new(value: T) -> Self {
        Self {
            inner: Mutex::new(value),
            waiting: AtomicUsize::new(0),
            released: AtomicU64::new(0),
            started: Instant::now(),
        }
    }
    fn now_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }
    fn held<'a>(&'a self, locked: LockResult<MutexGuard<'a, T>>) -> LockResult<Held<'a, T>> {
        match locked {
            Ok(guard) => Ok(Held { guard, fair: self }),
            Err(poisoned) => Err(PoisonError::new(Held {
                guard: poisoned.into_inner(),
                fair: self,
            })),
        }
    }
    /// Everyone but the collector.
    pub(crate) fn lock(&self) -> LockResult<Held<'_, T>> {
        self.waiting.fetch_add(1, Ordering::AcqRel);
        let guard = self.inner.lock();
        self.waiting.fetch_sub(1, Ordering::AcqRel);
        self.held(guard)
    }
    /// As `lock`, giving up when another holder kept it for all of `wait`.
    pub(crate) fn lock_within(&self, wait: Duration) -> Option<Held<'_, T>> {
        self.waiting.fetch_add(1, Ordering::AcqRel);
        let guard = lock_within(&self.inner, wait);
        self.waiting.fetch_sub(1, Ordering::AcqRel);
        guard.map(|guard| Held { guard, fair: self })
    }
    /// Give queued requests and short bursts priority but do not starve
    /// ongoing collection under a continuous stream of reads.
    fn can_collect(&self, asked: Instant) -> bool {
        if asked.elapsed() >= PATIENCE {
            return true;
        }
        let released = self.released.load(Ordering::Acquire);
        let quiet =
            released == 0 || self.now_ms().saturating_sub(released) >= GRACE.as_millis() as u64;
        quiet && self.waiting.load(Ordering::Acquire) == 0
    }
    pub(crate) fn lock_last(&self) -> LockResult<MutexGuard<'_, T>> {
        let asked = Instant::now();
        loop {
            while !self.can_collect(asked) {
                std::thread::sleep(Duration::from_millis(8));
            }
            let guard = self.inner.lock();
            // Another request may have both acquired and released the
            // mutex while we were waiting for it. Respect its grace too.
            if self.can_collect(asked) {
                return guard;
            }
            drop(guard);
        }
    }
}

/// Dropping a named-pipe request does not cancel its blocking callback.
/// Keep queued IPC and maintenance work bounded, including poisoned locks.
pub(crate) fn lock_within<T>(lock: &Mutex<T>, wait: Duration) -> Option<MutexGuard<'_, T>> {
    let asked = Instant::now();
    loop {
        match lock.try_lock() {
            Ok(guard) => return Some(guard),
            Err(TryLockError::Poisoned(e)) => return Some(e.into_inner()),
            Err(TryLockError::WouldBlock) => {
                let left = wait.saturating_sub(asked.elapsed());
                if left.is_zero() {
                    return None;
                }
                std::thread::sleep(left.min(Duration::from_millis(8)));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Fair;
    use std::sync::{atomic::Ordering, Arc};
    use std::time::{Duration, Instant};

    #[test]
    fn expired_requests_leave_no_waiters_behind() {
        let lock = Arc::new(Fair::new(()));
        let pass = lock.lock_last().unwrap();
        let queries: Vec<_> = (0..64)
            .map(|_| {
                let lock = Arc::clone(&lock);
                std::thread::spawn(move || {
                    assert!(lock.lock_within(Duration::from_millis(30)).is_none());
                })
            })
            .collect();
        for query in queries {
            query.join().unwrap();
        }
        assert_eq!(lock.waiting.load(Ordering::Acquire), 0);
        drop(pass);
        assert!(lock.lock_within(Duration::ZERO).is_some());
    }

    #[test]
    fn a_waiter_gets_in_between_two_turns_of_a_busy_collector() {
        let lock = Arc::new(Fair::new(vec!["first pass"]));
        let first_pass = lock.lock_last().unwrap();
        let asker = Arc::clone(&lock);
        let waiter = std::thread::spawn(move || {
            asker.lock().unwrap().push("request");
        });
        // Synchronize on the actual queue. Under load the OS may take
        // longer than a collector turn to schedule a newly spawned thread.
        let started = Instant::now();
        while lock.waiting.load(Ordering::Acquire) == 0 {
            assert!(started.elapsed() < Duration::from_secs(5));
            std::thread::yield_now();
        }
        drop(first_pass);
        lock.lock_last().unwrap().push("next pass");
        waiter.join().unwrap();
        assert_eq!(
            *lock.lock().unwrap(),
            ["first pass", "request", "next pass"]
        );
    }

    #[test]
    fn a_request_burst_yields_to_the_collector_at_its_deadline() {
        let lock = Fair::new(());
        let now = Instant::now();
        assert!(lock.can_collect(now));
        for _ in 0..10 {
            drop(lock.lock().unwrap());
            assert!(!lock.can_collect(now));
        }
        assert!(lock.can_collect(now - super::PATIENCE));
    }
}
