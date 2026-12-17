//! The portable display defaults captured from the active workbench panel.
//! Only presentation values belong here. A new machine supplies its own screens,
//! accounts, readings and session data.
use super::*;

const VERSION: u8 = 3;
const AGENTS: [&str; 5] = ["openai", "deepseek", "antigravity", "claude", "hermes"];
const PREVIOUS_AGENTS: [&str; 5] = ["openai", "claude", "hermes", "deepseek", "antigravity"];

pub(super) fn panel_layout() -> Value {
    json!({"hud": {"agents": AGENTS}})
}

pub(super) fn screen_style() -> Value {
    json!({"autoHide": true, "restStyle": "logos", "simpleStyle": "segments"})
}

pub(super) fn reset_defaults() -> Value {
    json!({"screen":screen_style(), "layout":panel_layout()})
}

/// The runtime seeds these on first use only. A stored settings file wins,
/// and so do preferences present in a legacy installation.
pub fn workbench_initial_settings(legacy: Option<&Value>) -> Value {
    let mut initial = json!({
        "appearance":"dark", "appearanceFollowsScreen":true, "quotaDisplay":"remaining"
    });
    if let Some(values) = legacy
        .map(|v| v.get("settings").unwrap_or(v))
        .and_then(Value::as_object)
    {
        merge(initial.as_object_mut().unwrap(), values);
    }
    initial
}

pub(super) fn apply(saved: &mut Saved) {
    if saved.workbench_preset.unwrap_or(0) >= VERSION {
        return;
    }
    if saved.workbench_preset.is_none() {
        seed_presentation(saved);
    }
    // Migrate the prior workbench default and its fast preset once. Preserve
    // other pairs and any delay the user later sets, including 50/50.
    let delay = |key: &str| saved.global.get(key).and_then(Value::as_u64);
    if saved.workbench_preset.is_some()
        && matches!(
            (delay("hoverDelayMs"), delay("collapseDelayMs")),
            (Some(50), Some(50)) | (Some(200), Some(400))
        )
    {
        for key in ["hoverDelayMs", "collapseDelayMs"] {
            saved.global.insert(key.into(), json!(25));
        }
    }
    if saved.workbench_preset.unwrap_or(0) < 2 {
        upgrade_agent_order(saved);
    }
    saved.workbench_preset = Some(VERSION);
}

fn upgrade_agent_order(saved: &mut Saved) {
    let old = json!(PREVIOUS_AGENTS);
    for layout in std::iter::once(&mut saved.shared_layout).chain(saved.layouts.values_mut()) {
        // An explicit block order takes precedence over the factory selection.
        if layout["order"]
            .as_array()
            .is_some_and(|order| !order.is_empty())
        {
            continue;
        }
        if let Some(agents) = layout.pointer_mut("/hud/agents") {
            if *agents == old {
                *agents = json!(AGENTS);
            }
        }
    }
}

fn seed_presentation(saved: &mut Saved) {
    let global = json!({
        "hoverDelayMs":25, "collapseDelayMs":25, "openImmediatelyAtTop":false,
        "botLogos":true, "requiresOptionToOpen":false
    });
    for (key, value) in global.as_object().unwrap() {
        saved.global.entry(key).or_insert_with(|| value.clone());
    }

    // The previous workbench seeded auto-hide to a bar. Keep that appearance
    // on known screens that inherited it, while a new screen starts with logos.
    if saved.screen_defaults.get("autoHide") == Some(&json!(true))
        && saved.screen_defaults.get("restStyle") == Some(&json!("bar"))
    {
        for id in saved
            .screens
            .keys()
            .chain(saved.layouts.keys())
            .cloned()
            .collect::<Vec<_>>()
        {
            let screen = saved.screens.entry(id).or_insert_with(|| json!({}));
            if let Some(settings) = screen.as_object_mut() {
                settings.entry("restStyle").or_insert(json!("bar"));
            }
        }
        saved
            .screen_defaults
            .insert("restStyle".into(), json!("logos"));
    }
    for (key, value) in screen_style().as_object().unwrap() {
        // A legacy rings switch is still an explicit choice.
        if key == "simpleStyle" && saved.screen_defaults.contains_key("showsRings") {
            continue;
        }
        saved
            .screen_defaults
            .entry(key)
            .or_insert_with(|| value.clone());
    }

    if saved.shared_layout == json!({}) {
        // Screens that used the previous shared layout keep their source list.
        // These entries are only created once. Later edits to the shared layout
        // or an explicit empty layout are never treated as another upgrade.
        for id in saved.screens.keys() {
            saved.layouts.entry(id).or_insert_with(|| json!({}));
        }
        saved.shared_layout = panel_layout();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn previous_factory_order_updates_once_without_reordering_custom_layouts() {
        let previous = json!({"hud":{"agents":PREVIOUS_AGENTS},"countdown":false});
        let ranked = json!({"hud":{"agents":PREVIOUS_AGENTS},"order":["claude","codex"]});
        let custom = json!({"hud":{"agents":["hermes","openai"]}});
        for marker in [None, Some(1)] {
            let mut saved = Saved {
                workbench_preset: marker,
                shared_layout: previous.clone(),
                ..Saved::default()
            };
            saved.layouts.insert("primary".into(), previous.clone());
            saved.layouts.insert("ranked".into(), ranked.clone());
            saved.layouts.insert("custom".into(), custom.clone());
            apply(&mut saved);
            let expected = json!({"hud":{"agents":AGENTS},"countdown":false});
            assert_eq!(saved.shared_layout, expected);
            assert_eq!(saved.layouts["primary"], expected);
            assert_eq!(saved.layouts["ranked"], ranked);
            assert_eq!(saved.layouts["custom"], custom);
            assert_eq!(saved.workbench_preset, Some(VERSION));

            saved.shared_layout = previous.clone();
            apply(&mut saved);
            assert_eq!(saved.shared_layout, previous);
        }
    }

    #[test]
    fn matched_fast_preset_migrates_once_without_replaying_other_upgrades() {
        let custom_order = json!({"hud":{"agents":PREVIOUS_AGENTS}});
        for (open, close, expected) in [
            (50, 50, (25, 25)),
            (200, 400, (25, 25)),
            (50, 75, (50, 75)),
            (150, 50, (150, 50)),
            (0, 0, (0, 0)),
        ] {
            let mut saved = Saved {
                workbench_preset: Some(2),
                shared_layout: custom_order.clone(),
                ..Saved::default()
            };
            saved.global.insert("hoverDelayMs".into(), json!(open));
            saved.global.insert("collapseDelayMs".into(), json!(close));
            apply(&mut saved);
            assert_eq!(saved.global["hoverDelayMs"], expected.0);
            assert_eq!(saved.global["collapseDelayMs"], expected.1);
            assert_eq!(saved.shared_layout, custom_order);
            saved.global.insert("hoverDelayMs".into(), json!(50));
            saved.global.insert("collapseDelayMs".into(), json!(50));
            apply(&mut saved);
            assert_eq!(saved.global["hoverDelayMs"], 50);
            assert_eq!(saved.global["collapseDelayMs"], 50);
        }
    }

    #[test]
    fn new_workbench_and_reset_use_the_same_portable_layout() {
        let dir = tempfile::tempdir().unwrap();
        let owner = Presentation::session_chat(dir.path().into(), None).unwrap();
        let view = owner.view();
        assert_eq!(view["sharedLayout"], panel_layout());
        assert_eq!(view["store"]["screenDefaults"], screen_style());
        assert_eq!(view["store"]["global"]["hoverDelayMs"], 25);
        assert_eq!(view["store"]["global"]["collapseDelayMs"], 25);
        assert_eq!(view["store"]["global"]["openImmediatelyAtTop"], false);
        assert_eq!(view["store"]["workbenchDefaults"], reset_defaults());
        assert_eq!(view["store"]["screens"], json!({}));
        assert_eq!(view["layouts"], json!({}));

        owner
            .set_layout(json!({"screen":"all","layout":{"style":{"width":680}}}))
            .unwrap();
        owner
            .tool("draft_hud", json!({"from":"default"}), &json!({}), None)
            .unwrap();
        assert_eq!(owner.view()["sharedLayout"], panel_layout());
        owner.discard_panel("all");
        assert_eq!(owner.view()["sharedLayout"]["style"]["width"], 680);
        assert_eq!(
            workbench_initial_settings(None)["quotaDisplay"],
            "remaining"
        );
        let imported =
            workbench_initial_settings(Some(&json!({"settings":{"quotaDisplay":"consumed"}})));
        assert_eq!(imported["quotaDisplay"], "consumed");
        assert_eq!(imported["appearanceFollowsScreen"], true);
    }

    #[test]
    fn explicit_hover_preferences_survive_seeding_and_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let previous = json!({"hoverDelayMs":50,"collapseDelayMs":50,"openImmediatelyAtTop":true});
        let legacy = json!({"global":previous});
        let owner = Presentation::session_chat(dir.path().into(), Some(&legacy)).unwrap();
        for (field, value) in previous.as_object().unwrap() {
            assert_eq!(owner.view()["store"]["global"][field], *value);
        }
        drop(owner);
        let reopened = Presentation::session_chat(dir.path().into(), None).unwrap();
        for (field, value) in previous.as_object().unwrap() {
            assert_eq!(reopened.view()["store"]["global"][field], *value);
        }
    }

    #[test]
    fn upgrade_leaves_old_screens_as_drawn_and_honors_later_edits() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("session-chat");
        fs::create_dir(&folder).unwrap();
        let path = folder.join("presentation.json");
        let old = json!({
            "screenDefaults":{"autoHide":true,"restStyle":"bar"},
            "global":{"hoverDelayMs":600},
            "screens":{"old":{"edge":"right"},"main":{"restStyle":"logos"}},
            "layouts":{"main":panel_layout()}
        })
        .to_string();
        fs::write(&path, &old).unwrap();
        let owner = Presentation::session_chat(dir.path().into(), None).unwrap();
        let view = owner.view();
        assert_eq!(
            view["store"]["screens"]["old"],
            json!({"edge":"right", "restStyle":"bar"})
        );
        assert_eq!(view["layouts"]["old"], json!({}));
        assert_eq!(view["layouts"]["main"], panel_layout());
        assert_eq!(view["sharedLayout"], panel_layout());
        assert_eq!(view["store"]["global"]["hoverDelayMs"], 600);
        assert_eq!(fs::read_to_string(&path).unwrap(), old);

        owner
            .set_layout(json!({"screen":"all","layout":{}}))
            .unwrap();
        let reopened = Presentation::session_chat(dir.path().into(), None)
            .unwrap()
            .view();
        assert_eq!(reopened["sharedLayout"], json!({}));
    }
}
