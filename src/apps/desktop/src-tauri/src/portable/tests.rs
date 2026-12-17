use super::*;
use std::{sync::Barrier, thread};

#[test]
fn only_the_fixed_installation_can_register_clients() {
    let temp = tempfile::tempdir().unwrap();
    let install = temp.path().join("Agent HUD");
    fs::create_dir(&install).unwrap();
    let installed = install.join(NAMES[0]);
    let portable = temp.path().join(NAMES[0]);
    fs::write(&portable, b"same package").unwrap();
    assert!(!is_installed_at(&installed, temp.path()));
    fs::copy(&portable, &installed).unwrap();
    assert!(is_installed_at(&installed, temp.path()));
    assert!(!is_installed_at(&portable, temp.path()));
}

fn package() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let original = tempfile::tempdir().unwrap();
    let source = original.path().join("有空格的工作台");
    fs::create_dir(&source).unwrap();
    for (index, name) in NAMES.iter().enumerate() {
        fs::write(source.join(name), [index as u8, 2, 3]).unwrap();
    }
    let cache = original.path().join("LocalAppData").join("runtime");
    (original, source.join(NAMES[0]), cache)
}

#[test]
fn limits_cache_launch_to_the_desktop_and_demo_entry_points() {
    let args = |text: &[&str]| text.iter().map(OsString::from).collect::<Vec<_>>();
    for ui in [
        &[][..],
        &["--demo"],
        &["--demo-script", "一个 相对路径.json"],
        &["--demo", "--demo-script", "showcase"],
    ] {
        assert!(is_ui(&args(ui)));
    }
    for cli in [
        &["--mcp"][..],
        &["--hook", "stop"],
        &["--demo", "--mcp"],
        &["--demo-script", "--mcp"],
        &["chrome-extension://example"],
    ] {
        assert!(!is_ui(&args(cli)));
    }
}

#[test]
fn reuses_a_complete_generation_and_does_not_relaunch_from_it() {
    let (_owner, exe, cache) = package();
    let first = prepare(&exe, &cache).unwrap().unwrap();
    let marker = fs::metadata(&first).unwrap().modified().unwrap();
    assert_eq!(prepare(&exe, &cache).unwrap().as_ref(), Some(&first));
    assert_eq!(prepare(&first, &cache).unwrap(), None);
    assert_eq!(fs::metadata(&first).unwrap().modified().unwrap(), marker);
    assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
    fs::write(exe.with_file_name(NAMES[2]), b"updated helper").unwrap();
    let updated = prepare(&exe, &cache).unwrap().unwrap();
    assert_ne!(first.parent(), updated.parent());
    assert_eq!(
        fs::read(updated.with_file_name(NAMES[2])).unwrap(),
        b"updated helper"
    );
}

#[test]
fn corrupt_cache_and_partial_source_never_launch() {
    let (_owner, exe, cache) = package();
    let corrupt = prepare(&exe, &cache).unwrap().unwrap();
    fs::write(corrupt.with_file_name(NAMES[1]), b"corrupt").unwrap();
    let repaired = prepare(&exe, &cache).unwrap().unwrap();
    assert_ne!(corrupt.parent(), repaired.parent());
    assert_eq!(prepare(&repaired, &cache).unwrap(), None);
    assert_eq!(
        hashes(&paths(&repaired).unwrap()).unwrap(),
        hashes(&paths(&exe).unwrap()).unwrap()
    );
    fs::remove_file(exe.with_file_name(NAMES[2])).unwrap();
    assert!(prepare(&exe, &cache).is_err());
    assert_eq!(fs::read_dir(&cache).unwrap().count(), 2);
}

#[test]
fn rejects_source_files_changed_during_staging() {
    let (_owner, exe, cache) = package();
    fs::create_dir_all(&cache).unwrap();
    let files = paths(&exe).unwrap();
    let expected = hashes(&files).unwrap();
    fs::write(&files[1], b"different").unwrap();
    assert!(stage(&files, &cache, &expected).is_err());
    assert_eq!(fs::read_dir(&cache).unwrap().count(), 0);
}

#[test]
fn simultaneous_launches_publish_one_verified_generation() {
    let (_owner, exe, cache) = package();
    let start = Barrier::new(6);
    thread::scope(|scope| {
        let workers: Vec<_> = (0..6)
            .map(|_| {
                scope.spawn(|| {
                    start.wait();
                    prepare(&exe, &cache).unwrap().unwrap()
                })
            })
            .collect();
        let targets: Vec<_> = workers
            .into_iter()
            .map(|work| work.join().unwrap())
            .collect();
        assert!(targets.iter().all(|target| target == &targets[0]));
    });
    assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
}
