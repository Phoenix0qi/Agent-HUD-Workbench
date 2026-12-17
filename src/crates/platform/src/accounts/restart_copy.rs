//! The restart copy: the last account readings, kept across launches so
//! quotas, balances and accounts are on screen from launch while each account
//! is read again (agent-hud-native-open's `RetainedUsageProvider` and its
//! `last-usage-report.json`). A restored reading keeps the time it was read,
//! is due again at once, and is replaced by the first reading of this run, or
//! kept and marked stale if that reading fails.
//!
//! The copy is rewritten at most every five minutes, as Open does, and once
//! more when the service stops, so the next launch starts from the readings
//! the app last showed.
use super::{AccountReading, Entry, Providers};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    time::Duration,
};

const FILE: &str = "last-account-readings.json";
const VERSION: u64 = 1;
const LIMIT: u64 = 32 * 1024 * 1024;
/// The restart copy is written at most this often.
pub(super) const SAVE_INTERVAL: Duration = Duration::from_secs(300);

#[derive(Default)]
pub(super) struct Restored {
    pub readings: Vec<(AccountReading, String)>,
    /// Scope of the cached readings, compared with current settings before use.
    pub account_homes: HashMap<String, Vec<PathBuf>>,
}

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE)
}

/// The kept readings of the providers in `readers`, each with the time it was
/// read. A missing, unreadable or foreign file restores nothing.
pub(super) fn load(data_dir: &Path, readers: Providers) -> Restored {
    let path = path(data_dir);
    let Some(copy) = fs::metadata(&path)
        .ok()
        .filter(|metadata| metadata.is_file() && metadata.len() <= LIMIT)
        .and_then(|_| fs::read(&path).ok())
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .filter(|copy| copy["version"] == VERSION)
    else {
        return Restored::default();
    };
    let rows = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let readings = copy["providers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|saved| {
            let provider = readers
                .iter()
                .map(|facts| facts.id)
                .find(|provider| saved["provider"] == *provider)?;
            let checked_at = saved["checkedAt"].as_str()?.to_owned();
            let reading = AccountReading {
                provider,
                quotas: rows(&saved["quotas"]),
                billing: rows(&saved["billing"]),
                account: Some(saved["account"].clone()).filter(Value::is_object),
                additional_accounts: rows(&saved["additionalAccounts"]),
                notice: saved["notice"].as_str().map(str::to_owned),
                session_records: rows(&saved["sessionRecords"]),
                services: rows(&saved["services"]),
                failure: None,
                unreviewed_hooks: vec![],
            };
            Some((reading, checked_at))
        })
        .collect();
    Restored {
        readings,
        account_homes: serde_json::from_value(copy["accountHomes"].clone()).unwrap_or_default(),
    }
}

/// The copy of `entries`: every provider that has been read at least once,
/// with its last good reading.
pub(super) fn copy(
    entries: &BTreeMap<&'static str, Entry>,
    account_homes: &HashMap<String, Vec<PathBuf>>,
) -> Value {
    let providers = entries
        .values()
        .filter_map(|entry| {
            let checked_at = entry.checked_at.as_ref()?;
            let reading = &entry.reading;
            Some(json!({
                "provider": reading.provider,
                "checkedAt": checked_at,
                "quotas": reading.quotas,
                "billing": reading.billing,
                "account": reading.account,
                "additionalAccounts": reading.additional_accounts,
                "notice": reading.notice,
                "sessionRecords": reading.session_records,
                "services": reading.services,
            }))
        })
        .collect::<Vec<_>>();
    json!({"version": VERSION, "providers": providers, "accountHomes": account_homes})
}

/// Serialize just the two file writers, never holding the account state
/// across disk I/O. A worker may have captured its snapshot before stop()
/// and then been descheduled. The shutdown reading must always win.
#[derive(Default)]
pub(super) struct Writer {
    finished: Mutex<bool>,
}

impl Writer {
    pub(super) fn checkpoint(&self, data_dir: &Path, copy: &Value) {
        let finished = self.finished.lock().unwrap_or_else(PoisonError::into_inner);
        if !*finished {
            save(data_dir, copy);
        }
    }

    pub(super) fn finish(&self, data_dir: &Path, copy: &Value) {
        let mut finished = self.finished.lock().unwrap_or_else(PoisonError::into_inner);
        *finished = true;
        save(data_dir, copy);
    }
}

/// Replaces the copy in `data_dir` with `copy`, readable by this user only.
pub(super) fn save(data_dir: &Path, copy: &Value) {
    let result = fs::create_dir_all(data_dir).and_then(|_| {
        crate::claude_plugin::write_private(&path(data_dir), copy.to_string().as_bytes())
    });
    if let Err(error) = result {
        // A desktop process can outlive the terminal that supplied stderr.
        let _ = writeln!(
            std::io::stderr().lock(),
            "The restart copy of account readings could not be saved: {error}"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shutdown_snapshot_survives_a_late_worker_and_a_new_launch_can_update_it() {
        let folder = tempfile::tempdir().unwrap();
        let data = folder.path().join("data");
        let file = path(&data);
        let reading = || serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap();
        let writer = Writer::default();
        writer.checkpoint(&data, &json!({"value": 1}));
        assert_eq!(reading(), json!({"value": 1}));
        writer.finish(&data, &json!({"value": 3}));
        writer.checkpoint(&data, &json!({"value": 2}));
        assert_eq!(reading(), json!({"value": 3}));
        Writer::default().checkpoint(&data, &json!({"value": 4}));
        assert_eq!(reading(), json!({"value": 4}));
    }

    #[test]
    fn shutdown_and_periodic_writes_leave_one_current_copy() {
        let folder = tempfile::tempdir().unwrap();
        let data = folder.path().join("data");
        for sequence in 0..8 {
            let writer = Writer::default();
            let start = std::sync::Barrier::new(2);
            std::thread::scope(|threads| {
                threads.spawn(|| {
                    start.wait();
                    writer.checkpoint(&data, &json!({"worker": sequence}));
                });
                start.wait();
                writer.finish(&data, &json!({"shutdown": sequence}));
            });
            let bytes = fs::read(path(&data)).unwrap();
            assert_eq!(
                serde_json::from_slice::<Value>(&bytes).unwrap(),
                json!({"shutdown": sequence})
            );
            assert_eq!(fs::read_dir(&data).unwrap().count(), 1);
        }
    }
}
