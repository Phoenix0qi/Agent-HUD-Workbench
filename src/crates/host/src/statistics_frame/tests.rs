use super::*;

fn normal() -> Frame {
    Frame {
        width: 900.,
        height: 600.,
        offset: Some((40., 20.)),
        maximized: false,
    }
}

#[test]
fn first_open_centres_the_full_native_frame() {
    let placed = fit(
        Frame::default(),
        PhysicalPosition::new(0, 0),
        PhysicalSize::new(1920, 1080),
        1.,
        (16., 40.),
    );
    assert_eq!(placed.size, PhysicalSize::new(1280, 820));
    assert_eq!(placed.origin, PhysicalPosition::new(312, 110));
}

#[test]
fn restores_relative_to_the_invoking_monitor_at_its_scale() {
    let placed = fit(
        normal(),
        PhysicalPosition::new(-1920, 48),
        PhysicalSize::new(1920, 1080),
        1.5,
        (16., 40.),
    );
    assert_eq!(placed.size, PhysicalSize::new(1350, 900));
    assert_eq!(placed.origin, PhysicalPosition::new(-1860, 78));
    assert_eq!(placed.minimum, LogicalSize::new(720., 560.));
}

#[test]
fn shrunk_work_area_limits_both_minimum_and_saved_size() {
    let origin = PhysicalPosition::new(1630, -100);
    let placed = fit(
        Frame {
            width: 4000.,
            height: 4000.,
            ..normal()
        },
        origin,
        PhysicalSize::new(1024, 640),
        1.5,
        (16., 40.),
    );
    assert_eq!(placed.size, PhysicalSize::new(1000, 580));
    assert_eq!(placed.origin, origin);
    assert_eq!(placed.minimum, LogicalSize::new(1000. / 1.5, 580. / 1.5));
    let placed = fit(
        Frame {
            offset: Some((-410., 9000.)),
            ..normal()
        },
        origin,
        PhysicalSize::new(1920, 1080),
        1.,
        (16., 40.),
    );
    assert_eq!(placed.origin, PhysicalPosition::new(1630, 340));
}

#[test]
fn maximized_round_trip_retains_the_last_normal_geometry() {
    let dir = tempfile::tempdir().unwrap();
    let memory = Memory::load(dir.path());
    let mut frame = normal();
    frame.update(None);
    frame.update(Some(Frame {
        width: 0.,
        ..normal()
    }));
    memory.record(frame);
    memory.flush();
    let restored = Memory::load(dir.path()).saved();
    assert_eq!(
        restored,
        Frame {
            maximized: true,
            ..normal()
        }
    );
}

#[test]
fn latest_resize_is_saved_without_closing() {
    let dir = tempfile::tempdir().unwrap();
    let memory = Memory::load(dir.path());
    for width in 1000..1024 {
        memory.record(Frame {
            width: f64::from(width),
            ..normal()
        });
    }
    let expected = Frame {
        width: 1023.,
        ..normal()
    };
    let start = Instant::now();
    while Memory::load(dir.path()).saved() != expected {
        assert!(
            start.elapsed() < Duration::from_secs(3),
            "timed out waiting for idle save"
        );
        std::thread::sleep(Duration::from_millis(35));
    }
}

#[test]
fn invalid_snapshots_fall_back_to_defaults() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("statistics-window.json");
    for bytes in [
        b"{".to_vec(),
        serde_json::to_vec(&Frame {
            height: -1.,
            ..normal()
        })
        .unwrap(),
    ] {
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(Memory::load(dir.path()).saved(), Frame::default());
    }
}
