//! The application's one snapshot cache: the runtime, the projection it last
//! published, and the owners each new projection reaches.
use crate::{activity, coordinator, extension, presentation, service::Service, system, tools};
use agent_hud_runtime::Runtime;
use serde_json::Value;
use std::sync::{Arc, PoisonError, RwLock};
use tauri::Manager;

/// Latest complete projection. Local tool discovery and agent messages can
/// use it while the next collection pass still holds the runtime.
pub(crate) type Published = Arc<RwLock<CachedSnapshot>>;

pub(crate) fn published(cache: &Published) -> Option<Arc<Value>> {
    cache
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .snapshot
        .clone()
}

pub(crate) struct Backend {
    pub(crate) runtime: Runtime,
    pub(crate) snapshot: Option<Arc<Value>>,
    pub(crate) latest_snapshot: Published,
    /// The display preferences' revision the cached snapshot was projected
    /// with; a pass after they change renders again even if Core has nothing new.
    pub(crate) projected: Option<u64>,
    pub(crate) tools: Option<Arc<tools::ToolsChannel>>,
    pub(crate) extension: Option<Arc<dyn extension::ProductExtension>>,
    pub(crate) share: Option<Arc<agent_hud_share::PhoneShare>>,
}
impl Backend {
    fn install_snapshot(&mut self, app: &tauri::AppHandle, mut value: Value) {
        let owner = app.state::<presentation::Presentation>();
        owner.project_snapshot(&mut value);
        self.projected = Some(owner.revision());
        app.state::<system::System>().project(&mut value);
        crate::appearance::remember(app, &value["settings"]);
        if let Some(tools) = &self.tools {
            value["connection"]["localTools"] = tools.configure(&value);
        }
        let changed = self
            .snapshot
            .as_ref()
            .is_none_or(|previous| !same_snapshot(previous, &value));
        // Every pass retains its current generatedAt. Move, do not deep-clone,
        // the new projection into the one application cache, even on quiet passes.
        self.snapshot = Some(Arc::new(value));
        let recovered = self
            .latest_snapshot
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .publish(self.snapshot.clone());
        if changed || recovered {
            self.publish_snapshot(app);
            if let (Some(extension), Some(snapshot)) = (&self.extension, &self.snapshot) {
                extension.observe_snapshot(Arc::clone(snapshot));
            }
            if let (Some(share), Some(snapshot)) = (&self.share, &self.snapshot) {
                share.observe(Arc::clone(snapshot));
            }
        } else if let Some(snapshot) = &self.snapshot {
            coordinator::snapshot(app, snapshot, false);
            if let Some(clock) = snapshot.get("generatedAt") {
                // UI reset/countdown/calendar boundaries still use the collector's
                // existing cadence without bridging another unchanged session list.
                activity::publish(app, "hud:clock", clock);
            }
        }
    }

    /// A pass that changed nothing the snapshot shows: the cached one stays,
    /// and the windows and the menu bar get only the time.
    pub(crate) fn keep_snapshot(&mut self, app: &tauri::AppHandle) {
        // Local IPC can recover even on a quiet desktop. A healthy listener
        // only incurs a status check; do not clone or publish unchanged data.
        if let (Some(tools), Some(snapshot)) = (&self.tools, &mut self.snapshot) {
            if tools.needs_repair() {
                let status = tools.configure(snapshot);
                if status != snapshot["connection"]["localTools"] {
                    Arc::make_mut(snapshot)["connection"]["localTools"] = status;
                    self.latest_snapshot
                        .write()
                        .unwrap_or_else(PoisonError::into_inner)
                        .publish(self.snapshot.clone());
                    self.publish_snapshot(app);
                    return;
                }
            }
        }
        let recovered = self
            .latest_snapshot
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .error
            .take()
            .is_some();
        if recovered {
            self.publish_snapshot(app);
        } else if let Some(snapshot) = &self.snapshot {
            coordinator::snapshot(app, snapshot, false);
            activity::publish(
                app,
                "hud:clock",
                &Value::String(chrono::Utc::now().to_rfc3339()),
            );
        }
    }

    pub(crate) fn publish_snapshot(&self, app: &tauri::AppHandle) {
        if let Some(snapshot) = &self.snapshot {
            activity::publish(app, "hud:snapshot", snapshot.as_ref());
            coordinator::snapshot(app, snapshot, true);
        }
    }

    pub(crate) fn request(
        &mut self,
        app: &tauri::AppHandle,
        method: &str,
        params: Value,
    ) -> Result<Value, String> {
        match self.runtime.request(method, params) {
            Ok(result) => {
                if result.get("schemaVersion").is_some() {
                    self.install_snapshot(app, result);
                    return Ok(serde_json::json!({"accepted":true}));
                }
                if result["unchanged"] == true {
                    self.keep_snapshot(app);
                    return Ok(serde_json::json!({"accepted":true}));
                }
                Ok(result)
            }
            Err(error) => {
                if matches!(method, "snapshot" | "request_snapshot" | "refresh")
                    && self
                        .latest_snapshot
                        .write()
                        .unwrap_or_else(PoisonError::into_inner)
                        .record_error(&error)
                {
                    activity::publish(app, "hud:snapshot-error", &Value::String(error.clone()));
                }
                Err(error)
            }
        }
    }
}

/// generatedAt identifies a newly built projection; it is not a fact change.
/// Every other field, including source/account checks and session revisions,
/// participates so clock-driven phase/coverage changes still reach subscribers.
fn same_snapshot(previous: &Value, next: &Value) -> bool {
    match (previous.as_object(), next.as_object()) {
        (Some(previous), Some(next)) => {
            previous.len() == next.len()
                && previous
                    .iter()
                    .all(|(key, value)| key == "generatedAt" || next.get(key) == Some(value))
        }
        _ => previous == next,
    }
}

#[derive(Clone, Default)]
pub(crate) struct CachedSnapshot {
    pub(crate) snapshot: Option<Arc<Value>>,
    error: Option<String>,
}
impl CachedSnapshot {
    fn publish(&mut self, snapshot: Option<Arc<Value>>) -> bool {
        self.snapshot = snapshot;
        self.error.take().is_some()
    }
    fn record_error(&mut self, error: &str) -> bool {
        if self.error.as_deref() == Some(error) {
            return false;
        }
        self.error = Some(error.to_owned());
        true
    }
}
impl serde::Serialize for CachedSnapshot {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("CachedSnapshot", 2)?;
        state.serialize_field("snapshot", &self.snapshot.as_deref())?;
        state.serialize_field("error", &self.error)?;
        state.end()
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;
    #[test]
    fn a_window_can_read_a_complete_snapshot_and_the_last_collection_error() {
        let value = Arc::new(serde_json::json!({"quotas":[{"vendor":"antigravity"}]}));
        let mut cache = CachedSnapshot::default();
        assert!(!cache.publish(Some(Arc::clone(&value))));
        assert!(cache.record_error("read failed"));
        assert!(!cache.record_error("read failed"));
        let first = cache.clone();
        assert!(cache.publish(Some(Arc::clone(&value))));
        assert_eq!(
            serde_json::to_value(first).unwrap(),
            serde_json::json!({"snapshot":*value,"error":"read failed"})
        );
        assert!(cache.error.is_none());
    }
}

#[tauri::command]
pub(crate) async fn cached_snapshot(
    service: tauri::State<'_, Service>,
) -> Result<CachedSnapshot, String> {
    // A newly opened window can paint the last complete snapshot while the
    // collector is indexing or serving a historical query.
    Ok(service
        .latest_snapshot
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .clone())
}
