//! Read-only comparison with the upstream source used to build this fork.
use reqwest::blocking::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

// Upstream v0.6.14, the parent of the first workbench change. Advance this
// only after incorporating a newer upstream revision into the workbench.
const BASE: &str = "a9b59e7ce49d2cb1f0767df9ddfbc33f48ff6e8b";
const REPOSITORY: &str = "jazzenchen/agent-hud-open";
const CACHE_TIME: Duration = Duration::from_secs(6 * 3600);
const RETRY_TIME: Duration = Duration::from_secs(60);
static LAST_CHECK: Mutex<Option<(Instant, Value)>> = Mutex::new(None);

pub fn check(refresh: bool) -> Value {
    // Serializes update checks only. A slow network never blocks collection,
    // approvals or any of the other native settings requests.
    let mut cache = LAST_CHECK.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((checked, result)) = cache.as_ref() {
        let ttl = if result["status"] == "error" {
            RETRY_TIME
        } else {
            CACHE_TIME
        };
        if !refresh && checked.elapsed() < ttl {
            return result.clone();
        }
    }
    let mut report = lookup().unwrap_or_else(|reason| json!({"status":"error","reason":reason}));
    report["checkedAt"] = chrono::Utc::now().to_rfc3339().into();
    report["base"] = BASE.into();
    *cache = Some((Instant::now(), report.clone()));
    report
}

fn lookup() -> Result<Value, &'static str> {
    let http = Client::builder()
        .user_agent("Agent-HUD-Workbench")
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "network")?;
    let comparison =
        format!("https://api.github.com/repos/{REPOSITORY}/compare/{BASE}...main?per_page=1");
    let reason = match compare(&http, &comparison) {
        Ok(report) => return Ok(report),
        Err(reason) => reason,
    };
    // The public branch feed remains available when GitHub's REST quota for
    // a shared IP is exhausted. A different tip alone does not prove ancestry.
    let feed = format!("https://github.com/{REPOSITORY}/commits/main.atom");
    let response = http
        .get(feed)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| reason)?;
    let mut prefix = Vec::new();
    response
        .take(16 * 1024)
        .read_to_end(&mut prefix)
        .map_err(|_| reason)?;
    let text = String::from_utf8_lossy(&prefix);
    let tip = feed_tip(&text).ok_or(reason)?;
    let status = if tip == BASE {
        "identical"
    } else {
        "different"
    };
    Ok(json!({"status":status,"tip":tip,"source":"feed"}))
}

#[derive(Deserialize)]
struct Commit {
    sha: String,
}

#[derive(Deserialize)]
struct Comparison {
    base_commit: Commit,
    status: String,
    ahead_by: u64,
    behind_by: u64,
}

fn compare(http: &Client, url: &str) -> Result<Value, &'static str> {
    let response = http
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .map_err(|_| "network")?;
    match response.status().as_u16() {
        200 => {}
        403 | 429 => return Err("limited"),
        _ => return Err("unavailable"),
    }
    let data: Comparison =
        serde_json::from_reader(response.take(12 * 1024 * 1024)).map_err(|_| "unavailable")?;
    comparison_report(data).ok_or("unavailable")
}

fn comparison_report(data: Comparison) -> Option<Value> {
    if data.base_commit.sha != BASE {
        return None;
    }
    match (data.status.as_str(), data.ahead_by, data.behind_by) {
        ("identical", 0, 0) | ("ahead", 1.., 0) | ("behind", 0, 1..) | ("diverged", 1.., 1..) => {
            Some(json!({"status":data.status,"ahead":data.ahead_by,"source":"compare"}))
        }
        _ => None,
    }
}

fn feed_tip(feed: &str) -> Option<&str> {
    let entry = feed.split_once("<entry>")?.1.trim_start();
    let id = entry
        .strip_prefix("<id>tag:github.com,2008:Grit::Commit/")?
        .split_once("</id>")?
        .0;
    (id.len() == 40 && id.bytes().all(|c| c.is_ascii_hexdigit())).then_some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comparison_uses_the_included_upstream_revision_and_its_relation() {
        let comparison = |base: &str, status: &str, ahead, behind| Comparison {
            base_commit: Commit { sha: base.into() },
            status: status.into(),
            ahead_by: ahead,
            behind_by: behind,
        };
        for (status, ahead, behind) in [
            ("ahead", 3, 0),
            ("identical", 0, 0),
            ("behind", 0, 1),
            ("diverged", 4, 2),
        ] {
            assert_eq!(
                comparison_report(comparison(BASE, status, ahead, behind)).unwrap()["status"],
                status
            );
        }
        assert!(comparison_report(comparison("other", "identical", 0, 0)).is_none());
        assert!(comparison_report(comparison(BASE, "ahead", 0, 0)).is_none());
        assert!(comparison_report(comparison(BASE, "unknown", 0, 0)).is_none());
    }

    #[test]
    fn fallback_checks_the_first_branch_entry_and_requires_a_full_commit_id() {
        let entry =
            |id: &str| format!("<entry>\n<id>tag:github.com,2008:Grit::Commit/{id}</id></entry>");
        let newest = "123456789abcdef0123456789abcdef012345678";
        assert_eq!(
            feed_tip(&format!("<feed>{}{}</feed>", entry(newest), entry(BASE))),
            Some(newest)
        );
        assert_eq!(feed_tip(&entry("short")), None);
        assert_eq!(feed_tip("<html>retry</html>"), None);
    }

    #[test]
    #[ignore = "live public GitHub check"]
    fn live_github_source_comparison() {
        let result = check(true);
        println!("{result}");
        assert_eq!(result["base"], BASE);
        assert_ne!(result["status"], "error");
        assert_eq!(check(false), result);
    }
}
