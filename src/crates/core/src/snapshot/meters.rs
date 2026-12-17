//! The meter view, the quota samples and the balance metrics, brought up to
//! date with the ledger before a snapshot is read from them.
use super::*;
use crate::l10n::tr;

impl crate::AgentHudCore {
    /// Use the exact clock that billing_rows will read, including its
    /// one-minute hold when a pass brought no new measurements.
    pub(super) fn prepare_billing(&mut self, at: i64) -> Result<(), String> {
        let revision = self.statistics.revision;
        if !self.accounts.billing.is_empty() && !self.meters.billing.current(revision, at) {
            if let Some(db) = &self.database {
                // Billed events are DeepSeek's (metering writes each event with
                // its log's source), so only DeepSeek logs are looked up.
                let deepseek = self
                    .usage_projection
                    .as_ref()
                    .unwrap()
                    .selected
                    .iter()
                    .filter(|path| {
                        self.logs
                            .get(*path)
                            .is_some_and(|log| log.source == "deepseek")
                    })
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect::<Vec<_>>();
                self.meters.billing.prepare(db, revision, &deepseek, at)?;
            }
        }
        Ok(())
    }

    /// Bring the meter view and quota samples up to date with the ledger.
    pub(crate) fn prepare_meters(&mut self) -> Result<i64, String> {
        let now = wall_clock_ms();
        self.statistics.observed_at = Some(now);
        if let Some(database) = &self.database {
            if self.meters.view.is_none() || !self.meters.changes.is_empty() {
                let paths = self
                    .usage_projection
                    .as_ref()
                    .unwrap()
                    .selected
                    .iter()
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect::<Vec<_>>();
                let result = if let Some(view) = &mut self.meters.view {
                    view.update(
                        database,
                        &paths,
                        &self.meters.changes,
                        now,
                        &self.price_regions,
                    )
                } else {
                    metering::View::load(database, &paths, now, &self.price_regions)
                        .map(|view| self.meters.view = Some(view))
                };
                if result.is_err() {
                    self.meters.view = None;
                    self.storage_issue = Some(tr!("Usage metrics could not be read from SQLite"))
                }
                self.meters.changes.clear();
            }
        }
        if let Some(view) = &mut self.meters.view {
            if view.valid_until.is_some_and(|until| now >= until) || now < view.loaded_at {
                view.refresh_clock(now);
            }
        }
        if self.meters.samples.is_none() {
            if let Some(database) = &self.database {
                match metering::samples(database, now) {
                    Ok(samples) => self.meters.samples = Some(samples),
                    Err(_) => {
                        self.storage_issue =
                            Some(tr!("Quota history could not be read from SQLite"))
                    }
                }
            }
        }
        Ok(now)
    }
}
