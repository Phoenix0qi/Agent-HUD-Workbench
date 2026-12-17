use super::{set_ending, spawn, SpawnGate};
use std::{
    io,
    process::{Command, Stdio},
    sync::{mpsc, Arc},
    time::Duration,
};

#[test]
fn pending_shutdown_blocks_launch_and_cancellation_restores_it() {
    let gate = SpawnGate::new();
    assert_eq!(gate.run(|| false, || Ok(7)).unwrap(), 7);
    gate.set_ending(true);
    let error = gate
        .run(
            || false,
            || -> io::Result<()> { panic!("nothing may start once the session is ending") },
        )
        .unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::Interrupted);
    gate.set_ending(false);
    assert_eq!(gate.run(|| false, || Ok(9)).unwrap(), 9);
}

#[test]
fn windows_shutdown_metric_also_blocks_without_a_window_notification() {
    let gate = SpawnGate::new();
    let error = gate
        .run(
            || true,
            || -> io::Result<()> { panic!("nothing may start while the system shuts down") },
        )
        .unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::Interrupted);
    assert!(gate.run(|| false, || Ok(())).is_ok());
}

#[test]
fn shutdown_transition_and_actual_launch_share_the_same_lock() {
    let gate = Arc::new(SpawnGate::new());
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let launcher = {
        let gate = Arc::clone(&gate);
        std::thread::spawn(move || {
            gate.run(
                || false,
                || {
                    entered_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                    Ok(())
                },
            )
            .unwrap();
        })
    };
    entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let (transition_tx, transition_rx) = mpsc::channel();
    let (ending_tx, ending_rx) = mpsc::channel();
    let ending = {
        let gate = Arc::clone(&gate);
        std::thread::spawn(move || {
            transition_tx.send(()).unwrap();
            gate.set_ending(true);
            ending_tx.send(()).unwrap();
        })
    };
    transition_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    // A spawn already under way may finish; once the switch to ending is
    // done, no new spawn gets through.
    assert!(matches!(
        ending_rx.recv_timeout(Duration::from_millis(50)),
        Err(mpsc::RecvTimeoutError::Timeout)
    ));
    release_tx.send(()).unwrap();
    launcher.join().unwrap();
    ending_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    ending.join().unwrap();
    assert_eq!(
        gate.run(|| false, || Ok(())).unwrap_err().kind(),
        io::ErrorKind::Interrupted
    );
}

#[test]
fn configured_command_is_checked_at_spawn_and_can_run_after_cancellation() {
    const CHILD: &str = "AGENT_HUD_TEST_SESSION_CHILD";
    if std::env::var_os(CHILD).is_none() {
        // The global gate is switched in a test process of its own, so tests
        // running alongside that read accounts or spawn helpers are not
        // affected.
        let name = format!(
            "{}::configured_command_is_checked_at_spawn_and_can_run_after_cancellation",
            module_path!().split_once("::").unwrap().1
        );
        let mut command = Command::new(std::env::current_exe().unwrap());
        crate::os::configure_command(&mut command);
        let output = command
            .args(["--exact", &name, "--nocapture"])
            .env(CHILD, "1")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        return;
    }
    let directory = tempfile::tempdir().unwrap();
    let marker = directory.path().join("started.txt");
    let name = format!(
        "{}::spawn_probe_writes_a_marker",
        module_path!().split_once("::").unwrap().1
    );
    let mut prepared = Command::new(std::env::current_exe().unwrap());
    crate::os::configure_command(&mut prepared);
    prepared
        .args(["--exact", &name])
        .env("AGENT_HUD_TEST_SESSION_MARKER", &marker)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    set_ending(true);
    assert!(super::is_ending());
    assert_eq!(
        spawn(&mut prepared).unwrap_err().kind(),
        io::ErrorKind::Interrupted
    );
    assert!(!marker.exists());
    set_ending(false);
    assert!(!super::is_ending());
    assert!(spawn(&mut prepared).unwrap().wait().unwrap().success());
    assert_eq!(std::fs::read_to_string(marker).unwrap(), "started");
}

#[test]
fn spawn_probe_writes_a_marker() {
    if let Some(path) = std::env::var_os("AGENT_HUD_TEST_SESSION_MARKER") {
        std::fs::write(path, "started").unwrap();
    }
}

#[test]
fn abandoned_query_expires_only_after_grace_when_windows_is_clear() {
    let start = std::time::Instant::now();
    let mut phase = super::Phase::Query(start);
    let deadline = start + super::QUERY_GRACE;
    assert!(phase.blocked(deadline - Duration::from_millis(1), false));
    assert!(phase.blocked(deadline + Duration::from_secs(60), true));
    assert!(!phase.blocked(deadline + Duration::from_secs(61), false));
    assert!(matches!(phase, super::Phase::Running));
    assert!(phase.blocked(deadline + Duration::from_secs(62), true));
}

#[test]
fn repeated_queries_extend_the_pause_and_never_weaken_a_confirmed_end() {
    let gate = SpawnGate::new();
    let start = std::time::Instant::now();
    *gate.lock() = super::Phase::Query(start - super::QUERY_GRACE);
    gate.query();
    assert!(gate.lock().blocked(start + Duration::from_secs(1), false));
    gate.set_ending(true);
    gate.query();
    assert!(gate.lock().blocked(start + Duration::from_secs(600), false));
    gate.set_ending(false);
    assert_eq!(gate.run(|| false, || Ok(7)).unwrap(), 7);
}

#[test]
fn codex_queue_recovers_a_stale_query_without_replaying_failed_attempts() {
    use crate::delivery::{
        DeliveryState, LocalClientPaths, LocalClients, NativeCodexTransport, Operation, Provider,
        QueueRoute, SendRequest, SessionTarget,
    };
    const CHILD: &str = "AGENT_HUD_TEST_QUEUE_GATE_CHILD";
    if std::env::var_os(CHILD).is_none() {
        // This exercises the real process-wide gate. Isolate from other tests.
        let name = std::thread::current().name().unwrap().to_owned();
        let mut command = Command::new(std::env::current_exe().unwrap());
        crate::os::configure_command(&mut command);
        let output = command
            .args(["--exact", &name, "--nocapture"])
            .env(CHILD, "1")
            .output()
            .unwrap();
        assert!(
            output.status.success() && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
            "{} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let dir = root.path();
    let program = dir.join("fake-codex.cmd");
    // A local fixture accepts exactly initialize, initialized, queue/add.
    // No user configuration, executable lookup, wake URL or client connection.
    std::fs::write(
        &program,
        concat!(
            "@echo off\r\n",
            "if not \"%~1\"==\"app-server\" exit /b 2\r\n",
            // cmd's set /p can swallow two LF-delimited frames in one pipe
            // read. Use a buffered line reader just like an app-server.
            "set \"HUD_TEST_QUEUE_FILE=%~dp0queue.txt\"\r\n",
            "\"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\" ",
            "-NoProfile -NonInteractive -Command \"",
            "$ErrorActionPreference='Stop'; ",
            "if (([Console]::ReadLine() | ConvertFrom-Json).method -ne 'initialize') {exit 3}; ",
            "[Console]::WriteLine((@{id=1;result=@{}} | ConvertTo-Json -Compress)); ",
            "if (([Console]::ReadLine() | ConvertFrom-Json).method -ne 'initialized') {exit 4}; ",
            "$line=[Console]::ReadLine(); ",
            "if (($line | ConvertFrom-Json).method -ne 'thread/queue/add') {exit 5}; ",
            "[IO.File]::AppendAllText($env:HUD_TEST_QUEUE_FILE,$line); ",
            "[Console]::WriteLine((@{id=2;result=@{queuedSubmission=@{}}} | ConvertTo-Json -Depth 4 -Compress))\"\r\n",
        ),
    )
    .unwrap();
    let marker = dir.join("queue.txt");
    let session = "00000000-0000-4000-8000-000000000001";
    let target = SessionTarget {
        provider: Provider::Codex,
        session_id: session.into(),
        thread_id: Some(session.into()),
        parent_id: None,
    };
    let service = LocalClients::with_transport(
        LocalClientPaths {
            claude_channel: dir.join("claude"),
            codex_data: dir.into(),
            receipts: dir.join("attempts"),
        },
        vec![target],
        Arc::new(NativeCodexTransport {
            queue: Some(QueueRoute {
                executable: program,
                environment: Default::default(),
                applications: Vec::new(),
            }),
        }),
        Duration::from_secs(5),
    )
    .unwrap();
    let send = |id: &str| {
        service
            .send(SendRequest {
                provider: Provider::Codex,
                session_id: session.into(),
                request_id: id.into(),
                text: "isolated test".into(),
                form: Default::default(),
                operation: Operation::Enqueue,
                expected_turn_id: None,
                model: None,
            })
            .unwrap()
    };
    let failed_id = "00000000-0000-4000-8000-000000000002";
    let new_id = "00000000-0000-4000-8000-000000000003";
    super::query_ending();
    let failed = send(failed_id);
    assert_eq!(failed.state, DeliveryState::Failed);
    assert!(failed
        .reason
        .as_deref()
        .unwrap()
        .contains("helper program was not started"));
    assert!(!marker.exists());
    std::thread::sleep(super::QUERY_GRACE);
    assert!(!super::is_ending());
    assert_eq!(send(failed_id).state, DeliveryState::Failed);
    assert!(!marker.exists());
    assert_eq!(send(new_id).state, DeliveryState::Queued);
    assert_eq!(send(new_id).state, DeliveryState::Queued);
    let writes = std::fs::read_to_string(marker).unwrap();
    assert_eq!(writes.matches("thread/queue/add").count(), 1);
    assert!(!writes.contains(failed_id));
    assert!(writes.contains(new_id));
}
