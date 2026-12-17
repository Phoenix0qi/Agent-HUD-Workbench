//! API balances consume only explicitly linked billing routes from the same
//! ledger. A familiar model name or today's login does not bind historical use.
use super::*;
use crate::l10n::tr;

#[cfg(test)]
mod tests;

const SLOT: i64 = 900_000;
const DAY: i64 = 86_400_000;
const WINDOWS: [i64; 2] = [3_600_000, 7 * DAY];

/// The cost window already includes the entire 15-minute slot that contains
/// its lower bound. At most 30 * 96 + 1 slots survive, however busy the log.
#[derive(Default)]
pub(super) struct Cache {
    revision: Option<u64>,
    as_of: i64,
    next_call: Option<i64>,
    slots: BTreeMap<i64, Slot>,
    replies: [Replies; 2],
}

struct Slot {
    tokens: u64,
    prices: [Option<i128>; 2],
}

#[derive(Default, Clone, Copy)]
struct Replies {
    sums: [(u64, u64, u64); 2],
    expires: Option<i64>,
}

impl Replies {
    fn add(&mut self, tokens: u64, span: u64, timed: bool, expires: i64) {
        let sum = &mut self.sums[usize::from(timed)];
        sum.0 += tokens;
        sum.1 += span;
        sum.2 += 1;
        self.expires = Some(self.expires.map_or(expires, |old| old.min(expires)));
    }
}

impl Cache {
    fn costs_current(&self, revision: u64, now: i64) -> bool {
        self.revision == Some(revision)
            && now >= self.as_of
            && self.next_call.is_none_or(|at| now < at)
    }

    pub(super) fn current(&self, revision: u64, now: i64) -> bool {
        self.costs_current(revision, now)
            && self
                .replies
                .iter()
                .all(|r| r.expires.is_none_or(|end| now < end))
    }

    pub(super) fn prepare(
        &mut self,
        db: &Connection,
        revision: u64,
        paths: &[String],
        now: i64,
    ) -> Result<(), String> {
        if self.current(revision, now) {
            return Ok(());
        }
        // A clock tick can expire a reply sample without invalidating cost
        // slots. Read only the expired window; never reprice the month on it.
        let costs = !self.costs_current(revision, now);
        let refresh = self
            .replies
            .map(|r| costs || r.expires.is_some_and(|end| now >= end));
        let since = if costs {
            (now - 30 * DAY).div_euclid(SLOT) * SLOT
        } else if refresh[1] {
            now - WINDOWS[1]
        } else {
            now - WINDOWS[0]
        };
        let mut slots = BTreeMap::new();
        let mut replies = [Replies::default(); 2];
        let mut next_call = None::<i64>;
        metering::query_deepseek_billing_events(db, paths, since, |row| {
            // Billing excludes the exact upper endpoint. Reply timestamps
            // include it. Revisit future calls even without a new revision.
            if row.at >= now {
                let due = row.at.max(now.saturating_add(1));
                next_call = Some(next_call.map_or(due, |at| at.min(due)));
                if row.at > now {
                    return;
                }
            }
            if costs && row.at < now {
                let slot = slots.entry(row.at.div_euclid(SLOT) * SLOT).or_insert(Slot {
                    tokens: 0,
                    prices: [Some(0); 2],
                });
                slot.tokens += row.usage.total();
                let tokens = metering::price_tokens(row.usage);
                // Price each call at its own date and tier before grouping.
                for (sum, region) in slot
                    .prices
                    .iter_mut()
                    .zip([pricing::Region::International, pricing::Region::China])
                {
                    *sum = sum.and_then(|known| {
                        pricing::cost_at(
                            &row.source,
                            &row.model,
                            &tokens,
                            true,
                            region,
                            Some(row.at),
                        )
                        .filter(|p| p.currency == region.currency())
                        .map(|p| known + p.amount_pico)
                    });
                }
            }
            let tokens = row.usage.output + row.usage.reasoning;
            if let Some((span, timed)) = metering::reply_span(tokens, row.duration, row.gap) {
                let start = row.at - span as i64;
                for (i, window) in WINDOWS.into_iter().enumerate() {
                    if refresh[i] && start >= now - window {
                        replies[i].add(tokens, span, timed, start + window + 1);
                    }
                }
            }
        })
        .map_err(|_| "Could not read billing usage")?;
        // Publish only a complete read. A failed cursor leaves the prior
        // revision and its expiry deadlines untouched for the next retry.
        if costs {
            self.slots = slots;
            self.next_call = next_call;
        }
        for (i, sample) in replies.into_iter().enumerate() {
            if refresh[i] {
                self.replies[i] = sample;
            }
        }
        self.as_of = now;
        self.revision = Some(revision);
        Ok(())
    }

    pub(super) fn metrics(
        &self,
        row: &Value,
        now: i64,
        roots: &[(PathBuf, &'static str)],
        pending: &HashMap<&str, Option<i64>>,
    ) -> Value {
        let bound = bound(row, roots);
        let currency = row["currency"].as_str().unwrap_or("");
        let index = match currency {
            "USD" => Some(0),
            "CNY" => Some(1),
            _ => None,
        };
        let reply = self
            .replies
            .iter()
            .find_map(|r| metering::reply_rate(r.sums))
            .unwrap_or(Value::Null);
        let reply_complete = bound
            && pending
                .get("deepseek")
                .is_none_or(|last| last.is_some_and(|t| t < now - 7 * 86_400_000));
        let mut periods = serde_json::Map::new();
        for (name, days, step) in [
            ("day", 1, 3_600_000i64),
            ("week", 7, 6 * 3_600_000),
            ("month", 30, 86_400_000),
        ] {
            let from = now - days * 86_400_000;
            let complete = bound
                && pending
                    .get("deepseek")
                    .is_none_or(|last| last.is_some_and(|t| t < from));
            let mut total = 0u64;
            let mut counted = false;
            let mut cost = 0i128;
            let mut unknown = false;
            let mut buckets = BTreeMap::<i64, (i128, bool)>::new();
            if bound {
                for (&at, slot) in self.slots.range(from.div_euclid(SLOT) * SLOT..) {
                    total += slot.tokens;
                    counted = true;
                    let price = index.and_then(|i| slot.prices[i]);
                    let bucket = buckets.entry(at.div_euclid(step) * step).or_default();
                    if let Some(p) = price {
                        cost += p;
                        bucket.0 += p
                    } else {
                        unknown = true;
                        bucket.1 = true
                    }
                }
            }
            let amount = (bound && complete && counted && !unknown).then_some(cost as f64 / 1e12);
            let per_day = amount.map(|c| c / days as f64);
            let observed_at = row["observedAt"]
                .as_str()
                .and_then(metering::date_ms)
                .unwrap_or(now);
            let run = per_day
                .zip(row["amount"].as_f64())
                .filter(|(p, a)| {
                    *p > 0. && *a > 0. && row["notice"].is_null() && row["status"] != "stale"
                })
                .and_then(|(p, a)| observed_at.checked_add((a / p * 86_400_000.) as i64))
                .and_then(DateTime::<Utc>::from_timestamp_millis)
                .map(|d| d.to_rfc3339());
            let series=buckets.into_iter().map(|(at,(p,unknown))|json!({"timestamp":DateTime::<Utc>::from_timestamp_millis(at).map(|d|d.to_rfc3339()),"amount":(!unknown&&complete).then_some(p as f64/1e12),"currency":currency})).collect::<Vec<_>>();
            periods.insert(name.into(),json!({"from":DateTime::<Utc>::from_timestamp_millis(from).map(|d|d.to_rfc3339()),"to":DateTime::<Utc>::from_timestamp_millis(now).map(|d|d.to_rfc3339()),"hours":days*24,"cost":amount.map(|amount|json!({"currency":currency,"amount":amount})),"burnRate":per_day.map(|per_day|json!({"currency":currency,"perDay":per_day})),"runsOutAt":run,"replyRate":if reply_complete{reply.clone()}else{Value::Null},"consumed":(bound&&complete&&counted).then(||json!({"used":total,"capacity":null,"unit":"tokens"})),"tokensPerHour":(bound&&complete&&counted).then_some(total as f64/(days*24)as f64),"series":series,"coverage":{"complete":complete,"notice":if !bound{Some(tr!("No exact local billing route/account home is linked to this balance"))}else if !complete{Some(tr!("The linked local usage ledger is still indexing"))}else if unknown{Some(tr!("Some recorded requests have no price in this currency"))}else{None}}}));
        }
        json!({"periods":periods,"defaultPeriod":"day","estimate":"local-recorded-requests","pricingSnapshot":pricing::checked_on()})
    }
}

/// Whether a balance is DeepSeek's own API account and its local Harness
/// home is one this Mac reads, so its recorded calls are billed to it.
pub(super) fn bound(row: &Value, roots: &[(PathBuf, &'static str)]) -> bool {
    let home = row["consumerHome"].as_str();
    row["vendor"] == "deepseek"
        && row["consumerRoutes"]
            .as_array()
            .is_some_and(|a| a.iter().any(|v| v == "deepseek-official"))
        && home.is_some_and(|h| {
            roots.iter().any(|(root, source)| {
                *source == "deepseek"
                    && root.parent().is_some_and(|p| {
                        p.canonicalize().unwrap_or_else(|_| p.into())
                            == Path::new(h)
                                .canonicalize()
                                .unwrap_or_else(|_| PathBuf::from(h))
                    })
            })
        })
}

/// The balance at or below which an account runs low, by currency (Open's
/// AlertPolicy.balanceWarnings). A balance in another currency is fine until
/// it runs out.
const BALANCE_WARNINGS: [(&str, f64); 2] = [("CNY", 10.0), ("USD", 2.0)];

/// A balance's level (Open's AlertPolicy.balanceLevel): critical while its
/// service refuses it for calls or at or below zero, warning at or below its
/// currency's line, else normal; none for an amount that is not a number.
pub fn balance_level(row: &Value) -> Option<&'static str> {
    if row["available"] == false {
        return Some("critical");
    }
    let amount = row["amount"]
        .as_f64()
        .or_else(|| row["amount"].as_str()?.parse().ok())?;
    if !amount.is_finite() {
        return None;
    }
    let line = BALANCE_WARNINGS
        .iter()
        .find(|(currency, _)| row["currency"] == *currency)
        .map(|(_, line)| *line);
    Some(if amount <= 0.0 {
        "critical"
    } else if line.is_some_and(|line| amount <= line) {
        "warning"
    } else {
        "normal"
    })
}

#[cfg(test)]
mod balance_level_tests {
    use super::balance_level;
    use serde_json::json;

    #[test]
    fn a_balance_runs_low_at_its_currencys_line_and_out_at_zero() {
        let level = |amount: f64, currency: &str| {
            balance_level(&json!({"amount": amount, "currency": currency}))
        };
        assert_eq!(level(8.85, "CNY"), Some("warning"));
        assert_eq!(level(10.0, "CNY"), Some("warning"));
        assert_eq!(level(10.01, "CNY"), Some("normal"));
        assert_eq!(level(2.0, "USD"), Some("warning"));
        assert_eq!(level(1.0, "EUR"), Some("normal"));
        assert_eq!(level(0.0, "EUR"), Some("critical"));
        assert_eq!(
            balance_level(&json!({"amount": 50, "currency": "CNY", "available": false})),
            Some("critical")
        );
        assert_eq!(balance_level(&json!({"currency": "CNY"})), None);
    }
}
