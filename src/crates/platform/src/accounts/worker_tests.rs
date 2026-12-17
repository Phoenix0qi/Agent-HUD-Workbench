use super::super::{AccountReading, AccountService};
use super::*;
use std::sync::{atomic::AtomicUsize, mpsc};

const WAIT: Duration = Duration::from_secs(5);

fn wait_until(mut ready: impl FnMut() -> bool) {
    let deadline = Instant::now() + WAIT;
    while !ready() {
        assert!(Instant::now() < deadline, "account worker timed out");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn a_reader_panic_backs_off_only_that_account_and_a_later_read_can_succeed() {
    static TRIES: AtomicUsize = AtomicUsize::new(0);
    static FIRST: Provider = Provider::new("codex", |_| {
        if TRIES.fetch_add(1, Ordering::SeqCst) == 0 {
            panic!("sensitive fixture text");
        }
        Ok(AccountReading::empty("codex"))
    });
    static NEXT: Provider = Provider::new("deepseek", |_| Ok(AccountReading::empty("deepseek")));
    static READERS: [&Provider; 2] = [&FIRST, &NEXT];
    let dir = tempfile::tempdir().unwrap();
    let service = AccountService::with_readers(
        dir.path().join("home"),
        dir.path().join("data"),
        ["codex", "deepseek"].map(String::from).into(),
        CollectionGate::default(),
        &READERS,
    )
    .unwrap();
    wait_until(|| {
        service
            .shared
            .state
            .lock()
            .unwrap()
            .entries
            .contains_key("deepseek")
    });
    {
        let mut state = service.shared.state.lock().unwrap();
        let first = &state.entries["codex"];
        assert_eq!(first.failure, Some("transient"));
        assert_eq!(first.failures, 1);
        assert!(!first.notice.as_deref().unwrap().contains("sensitive"));
        assert!(due_after(&FIRST, first, &state) > Duration::from_secs(50));
        assert!(!state.entries["deepseek"].failed);
        // Advance the fixture past the real request spacing.
        state.entries.get_mut("codex").unwrap().attempted -= Duration::from_secs(61);
    }
    service.refresh();
    wait_until(|| !service.shared.state.lock().unwrap().entries["codex"].failed);
    assert_eq!(TRIES.load(Ordering::SeqCst), 2);
    service.stop();
    wait_until(|| Arc::strong_count(&service.shared) == 1);
}

#[test]
fn an_unexpected_worker_unwind_restarts_but_shutdown_cancels_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let service = AccountService::with_readers(
        dir.path().join("home"),
        dir.path().join("data"),
        Default::default(),
        CollectionGate::default(),
        &[],
    )
    .unwrap();
    let mut attempts = 0;
    supervise(&service.shared, Duration::ZERO, || {
        attempts += 1;
        if attempts == 1 {
            panic!("simulated interrupted notification");
        }
    });
    assert_eq!(attempts, 2);
    let shared = Arc::clone(&service.shared);
    let (started, attempt) = mpsc::channel();
    let (exited, done) = mpsc::channel();
    let handle = std::thread::spawn(move || {
        supervise(&shared, Duration::from_secs(60), || {
            started.send(()).unwrap();
            panic!("simulated interrupted notification");
        });
        exited.send(()).unwrap();
    });
    attempt.recv_timeout(WAIT).unwrap();
    service.stop();
    done.recv_timeout(WAIT).unwrap();
    handle.join().unwrap();
    assert!(attempt.try_recv().is_err());
}
