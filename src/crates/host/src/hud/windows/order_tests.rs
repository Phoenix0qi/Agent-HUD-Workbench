use super::*;
use windows::{
    core::w,
    Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, ShowWindow, HWND_NOTOPMOST, HWND_TOP, SW_HIDE,
        SW_SHOWNOACTIVATE, WS_POPUP, WS_VISIBLE,
    },
};

#[test]
fn startup_enter_switch_and_eventless_recovery_share_a_throttled_schedule() {
    let mut watch = Schedule::default();
    let start = Instant::now();
    let (mut a, mut b) = (0u8, 1u8);
    let app = HWND(std::ptr::from_mut(&mut a).cast());
    let other = HWND(std::ptr::from_mut(&mut b).cast());
    let mut step =
        |ms: u64, inside, front| watch.due(start + Duration::from_millis(ms), inside, || front);
    assert_eq!(step(0, false, app), Some(Probe::Interaction));
    assert_eq!(step(10, false, app), None);
    assert_eq!(step(20, true, app), Some(Probe::Interaction));
    assert_eq!(step(120, true, other), Some(Probe::Interaction));
    assert_eq!(step(220, false, other), None);
    assert_eq!(step(600, false, other), None);
    assert_eq!(step(800, false, other), Some(Probe::Periodic));
    assert_eq!(step(802, false, other), None);
}

#[test]
fn healthy_idle_windows_do_not_request_a_native_walk_on_each_pointer_sample() {
    let mut schedule = Schedule::default();
    let start = Instant::now();
    let mut probes = 0;
    let mut foreground_reads = 0;
    for frame in 0..=3750 {
        let now = start + Duration::from_millis(frame * 16);
        if schedule
            .due(now, false, || {
                foreground_reads += 1;
                HWND::default()
            })
            .is_some()
        {
            probes += 1;
        }
    }
    assert!((80..=94).contains(&probes));
    assert!(foreground_reads < 635);
}

#[test]
fn a_second_monitor_tooltip_or_mouse_overlay_does_not_trigger_a_raise_loop() {
    let monitor = RECT {
        left: -1600,
        top: -80,
        right: 0,
        bottom: 900,
    };
    let mut app = RECT {
        left: 0,
        top: 0,
        right: 1000,
        bottom: 1000,
    };
    assert!(!overlaps(monitor, app));
    app.left = -10;
    assert!(overlaps(monitor, app));
    assert!(!overlaps(monitor, RECT::default()));
    assert!(!relevant(WS_EX_TRANSPARENT.0, true, Probe::Periodic));
    let top = WS_EX_TOPMOST.0;
    for style in [
        top | WS_EX_TOOLWINDOW.0,
        top | WS_EX_NOACTIVATE.0,
        top | WS_EX_TRANSPARENT.0,
    ] {
        assert!(!relevant(style, true, Probe::Interaction));
    }
    assert!(!relevant(top, true, Probe::Periodic));
    assert!(!relevant(top, false, Probe::Interaction));
    assert!(relevant(top, true, Probe::Interaction));
    assert!(relevant(0, false, Probe::Periodic));
}

// Only private off-screen, non-activating tool windows, with no webview, taskbar
// entries, desktop input or dependence on which app the user has in front.
struct Pane(HWND);
impl Pane {
    fn new() -> Self {
        Self(unsafe {
            CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                w!("STATIC"),
                w!("HUD order test"),
                WS_POPUP | WS_VISIBLE,
                -30000,
                -30000,
                64,
                64,
                None,
                None,
                None,
                None,
            )
            .unwrap()
        })
    }
    fn after(&self, other: HWND) {
        unsafe {
            SetWindowPos(
                self.0,
                Some(other),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            )
            .unwrap();
        }
    }
}
impl Drop for Pane {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

#[test]
fn native_order_must_win_even_when_the_topmost_flag_claims_success() {
    let hud = Pane::new();
    let cover = Pane::new();
    let mut original = RECT::default();
    unsafe {
        GetWindowRect(hud.0, &mut original).unwrap();
    }
    for _ in 0..8 {
        hud.after(HWND_NOTOPMOST);
        cover.after(HWND_TOP);
        assert!(obstructed(hud.0, Probe::Periodic));
        // Replay the live fault: actual application above, stale style bit on.
        assert!(needs_repair(hud.0, true, Probe::Periodic));
        raise(hud.0, false);
        assert!(!obstructed(hud.0, Probe::Periodic));
        let mut now = RECT::default();
        unsafe {
            assert_ne!(GetForegroundWindow(), hud.0);
            assert_ne!(
                GetWindowLongW(hud.0, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0,
                0
            );
            GetWindowRect(hud.0, &mut now).unwrap();
        }
        assert_eq!(original, now);
    }
    hud.after(HWND_NOTOPMOST);
    unsafe {
        let _ = ShowWindow(hud.0, SW_HIDE);
    }
    assert!(!obstructed(hud.0, Probe::Periodic));
    for redisplay in [false, true] {
        raise(hud.0, redisplay);
        assert!(!unsafe { IsWindowVisible(hud.0) }.as_bool());
    }
    unsafe {
        let _ = ShowWindow(hud.0, SW_SHOWNOACTIVATE);
    }
    assert!(obstructed(hud.0, Probe::Periodic));
    raise(hud.0, true);
    assert!(!obstructed(hud.0, Probe::Periodic));
}

#[test]
fn legacy_acrylic_accepts_palette_changes_and_detaches_from_a_real_window() {
    use crate::shell::accent::{acrylic, tint, Glass};
    let window = Pane::new();
    for (a, r, g, b) in [
        (153, 18, 24, 39),
        (64, 30, 28, 35),
        (109, 245, 240, 233),
        (64, 237, 242, 249),
    ] {
        let glass = Glass {
            dark: r < 100,
            regular: true,
            argb: Some([a, r, g, b]),
        };
        assert_eq!(tint(glass), (a, r, g, b));
        assert!(acrylic(window.0, Some(glass)));
    }
    assert!(acrylic(window.0, None));
}
