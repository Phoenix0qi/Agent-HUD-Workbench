use super::super::{settle::settle, AccountReading, AccountService, CollectionGate};
use chrono::{Duration, Utc};
use serde_json::json;
use std::{collections::HashSet, time::Instant};

#[test]
fn ageing_and_refreshing_preserve_the_original_observation() {
    let dir = tempfile::tempdir().unwrap();
    let service = AccountService::with_readers(
        dir.path().join("home"),
        dir.path().join("data"),
        HashSet::new(),
        CollectionGate::default(),
        &[],
    )
    .unwrap();
    let now = Utc::now();
    let old = (now - Duration::minutes(16)).to_rfc3339();
    let future = (now + Duration::hours(1)).to_rfc3339();
    let set = |id: &'static str, time: &str| {
        let mut state = service.shared.state.lock().unwrap();
        state.enabled.insert(id.to_owned());
        let mut reading = AccountReading::empty(id);
        if id == "codex" {
            reading.quotas = vec![
                json!({"id":"weekly","usedPercent":60,"status":"normal"}),
                json!({"id":"unknown","usedPercent":null,"status":"normal"}),
            ];
        } else {
            reading.billing = vec![json!({"amount":75.52}), json!({"amount":0,"stale":true})];
        }
        settle(
            &mut state.entries,
            agent_hud_agents::account_provider(id).unwrap(),
            Ok(reading),
            (Instant::now(), now.timestamp_millis()),
            0,
        );
        state.entries.get_mut(id).unwrap().checked_at = Some(time.to_owned());
    };
    for (stamp, stale) in [(&old, true), (&future, false)] {
        set("codex", stamp);
        set("deepseek", stamp);
        let result = service.projection();
        assert_eq!(result.quotas[0]["observedAt"], stamp.as_str());
        assert_eq!(result.quotas[0]["usedPercent"], 60);
        assert_eq!(
            result.quotas[0]["status"],
            if stale { "stale" } else { "normal" }
        );
        assert_eq!(result.quotas[1]["status"], "normal");
        assert_eq!(result.billing[0]["observedAt"], stamp.as_str());
        assert_eq!(result.billing[0]["amount"], 75.52);
        assert_eq!(result.billing[0]["stale"] == true, stale);
        assert_eq!(result.billing[1]["stale"], true);
    }
}
