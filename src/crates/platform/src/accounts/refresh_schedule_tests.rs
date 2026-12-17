use super::*;

#[test]
fn recently_finished_turns_trigger_one_follow_up_per_account() {
    let now = chrono::Utc::now().timestamp_millis();
    for (source, provider) in [
        ("codex", "codex"),
        ("deepseek", "deepseek"),
        ("pi", "deepseek"),
        ("opencode", "glm"),
    ] {
        let mut state = control();
        let mut entry = read_ago(provider, 20);
        entry.spread = 60;
        state.running.insert(source.into());
        state.finished.insert(source.into(), now);
        let after = due_after(facts(provider), &entry, &state);
        assert!(after > Duration::from_secs(2) && after <= Duration::from_secs(3));

        // If the last request began 2 s ago, a burst waits for the 10 s floor.
        let recent = read_ago(provider, 2);
        let after = due_after(facts(provider), &recent, &state);
        assert!(after > Duration::from_secs(7) && after <= Duration::from_secs(8));

        // A read started just after turn/end can precede the actual posting.
        entry.attempted_ms = now - 2_000;
        state.finished.insert(source.into(), now - 4_000);
        assert_eq!(due_after(facts(provider), &entry, &state), Duration::ZERO);
        entry.attempted_ms = now;
        assert!(due_after(facts(provider), &entry, &state) > Duration::from_secs(40));
    }
}

#[test]
fn explicit_refresh_coalesces_repeats_and_honors_the_vendors_deadline() {
    let mut entry = read_ago("deepseek", 1);
    let mut state = control();
    state.manual.insert("deepseek".into());
    let wait = due_after(facts("deepseek"), &entry, &state);
    assert!(wait > Duration::from_secs(1) && wait <= Duration::from_secs(2));
    entry = read_ago("deepseek", 4);
    assert_eq!(due_after(facts("deepseek"), &entry, &state), Duration::ZERO);
    entry.retry_at = Some(Instant::now() + Duration::from_secs(300));
    assert!(due_after(facts("deepseek"), &entry, &state) > Duration::from_secs(299));

    state.manual.clear();
    state
        .finished
        .insert("deepseek".into(), chrono::Utc::now().timestamp_millis());
    entry.failures = 3;
    entry.retry_at = None;
    assert!(due_after(facts("deepseek"), &entry, &state) > Duration::from_secs(235));
}

#[test]
fn live_windows_and_balances_follow_active_sessions_between_turn_ends() {
    let mut state = control();
    state.running.insert("codex".into());
    let mut quota = read_ago("codex", 60);
    quota.reading.quotas.push(json!({"usedPercent":20}));
    quota.spread = 60;
    let mut balance = read_ago("deepseek", 60);
    balance.reading.billing.push(json!({"amount":20}));
    balance.spread = 60;
    for entry in [&quota, &balance] {
        assert_eq!(
            due_after(facts(entry.reading.provider), entry, &state),
            Duration::ZERO
        );
    }
    state.running.clear();
    assert!(due_after(facts("deepseek"), &balance, &state) > Duration::from_secs(175));
}

#[test]
fn next_turn_and_child_activity_do_not_hide_or_erase_an_unread_finish() {
    let temp = tempfile::tempdir().unwrap();
    let service = AccountService::with_readers(
        temp.path().join("home"),
        temp.path().join("data"),
        HashSet::new(),
        CollectionGate::default(),
        &[],
    )
    .unwrap();
    let now = chrono::Utc::now();
    let early = (now - chrono::Duration::seconds(5)).to_rfc3339();
    let later = (now - chrono::Duration::seconds(1)).to_rfc3339();
    let active = json!({"source":"codex","state":"running","liveFacts":{"observedAt":now.to_rfc3339(),"endedAt":null}});
    service.update_activity(&json!({
        "sessions":[active],
        "islandEvents":{"items":[
            {"kind":"completion","source":"codex","at":later},
            {"kind":"completion","source":"codex","at":early},
            {"kind":"quota-reset","source":"deepseek","at":later}
        ]}
    }));
    service.update_activity(&json!({"sessions":[active],"islandEvents":{"items":[]}}));
    let state = service.shared.state.lock().unwrap();
    assert!(state.running.contains("codex"));
    assert_eq!(state.finished.get("codex").copied(), date_ms(&later));
    assert!(!state.finished.contains_key("deepseek"));
    let mut entry = read_ago("deepseek", 15);
    entry.reading.billing.push(json!({"amount":20}));
    let delay = due_after(facts("deepseek"), &entry, &state);
    assert!(delay <= Duration::from_secs(2));
}

#[test]
fn a_completed_session_publishes_a_changed_deepseek_balance_through_the_worker() {
    static READS: AtomicUsize = AtomicUsize::new(0);
    static BALANCE: Provider = Provider::new("deepseek", |_| {
        let amount = if READS.fetch_add(1, Ordering::SeqCst) == 0 {
            22
        } else {
            19
        };
        let mut reading = AccountReading::empty("deepseek");
        reading.account = Some(json!({"id":"wallet","provider":"deepseek"}));
        reading.billing.push(json!({"id":"wallet:CNY","accountId":"wallet","vendor":"deepseek","amount":amount,"currency":"CNY"}));
        Ok(reading)
    });
    static READERS: [&Provider; 1] = [&BALANCE];
    let temp = tempfile::tempdir().unwrap();
    let service = AccountService::with_readers(
        temp.path().join("home"),
        temp.path().join("data"),
        ["deepseek".to_string()].into(),
        CollectionGate::default(),
        &READERS,
    )
    .unwrap();
    let await_balance = |amount| {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !service
            .projection()
            .billing
            .iter()
            .any(|row| row["amount"] == amount)
        {
            assert!(
                Instant::now() < deadline,
                "balance {amount} did not reach the projection"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    };
    await_balance(22);
    {
        let mut state = service.shared.state.lock().unwrap();
        let entry = state.entries.get_mut("deepseek").unwrap();
        entry.attempted -= Duration::from_secs(20);
        entry.attempted_ms -= 20_000;
    }
    let at = (chrono::Utc::now() - chrono::Duration::seconds(4)).to_rfc3339();
    service.update_activity(
        &json!({"islandEvents":{"items":[{"kind":"completion","source":"deepseek","at":at}]}}),
    );
    await_balance(19);
    assert_eq!(READS.load(Ordering::SeqCst), 2);
}
