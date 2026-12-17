//! Project browser responses onto the fields needed by the console.
use serde_json::{json, Value};
pub(super) fn read_request(op: &str, a: &Value) -> Result<Option<(&'static str, Value)>, String> {
    Ok(Some(match op {
        "sessions" => {
            let mut p = json!({"scope":if a["all"]==true || a["search"].as_str().is_some_and(|s|!s.trim().is_empty()){"all"}else{"month"},
      "rootsOnly":true,"includeTitleHints":true,"limit":90,"offset":a["offset"].as_u64().unwrap_or_default().min(1000000)});
            for key in ["search", "source", "project", "state"] {
                if let Some(s) = a[key].as_str().filter(|s| !s.is_empty() && s.len() <= 1500) {
                    p[key] = s.into();
                }
            }
            if a["unassigned"] == true {
                p["project"] = Value::Null;
            }
            if a["state"] != "waiting" && a["state"] != "running" {
                p.as_object_mut().unwrap().remove("state");
            }
            ("sessions", p)
        }
        "children" => {
            let source = a["source"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.len() <= 80)
                .ok_or("请指定智能体")?;
            let parent = a["parentId"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.len() <= 1500)
                .ok_or("缺少主会话")?;
            (
                "sessions",
                json!({"source":source,"parentId":parent,"scope":"all","rootsOnly":false,
                "offset":a["offset"].as_u64().unwrap_or(0).min(1000000),"limit":16,"includeTitleHints":true}),
            )
        }
        "history" | "preview" => {
            let id = a["id"].as_str().ok_or("缺少会话")?;
            let source = a["source"].as_str().ok_or("缺少来源")?;
            let before = a["before"].as_u64();
            (
                "session_messages",
                json!({"id":id,"source":source,"messageTail":before.is_none(),"messageBefore":before,
      "messageCursor":0,"messageLimit":160}),
            )
        }
        "stats" => {
            let days = match a["days"].as_i64() {
                Some(1) => 1,
                Some(7) => 7,
                _ => 30,
            };
            let to = chrono::Utc::now();
            let from = to - chrono::Duration::days(days);
            (
                "statistics",
                json!({"from":from.to_rfc3339(),"to":to.to_rfc3339(),"bucketMinutes":if days==1{60}else{1440},
     "tokenKinds":["input","output","cacheRead","cacheWrite","reasoning"],"timeZone":a["zone"].as_str().filter(|v|v.len()<64).unwrap_or("UTC")}),
            )
        }
        _ => return Ok(None),
    }))
}
fn keep(v: &mut Value, keys: &[&str]) {
    if let Some(m) = v.as_object_mut() {
        m.retain(|k, _| keys.contains(&k.as_str()));
    }
}
pub(super) fn project(op: &str, mut v: Value) -> Value {
    match op {
        "sessions" | "children" => {
            keep(
                &mut v,
                &[
                    "items",
                    "total",
                    "sources",
                    "projects",
                    "projectLabels",
                    "stateCounts",
                    "nextOffset",
                    "revision",
                ],
            );
            for row in v["items"].as_array_mut().into_iter().flatten() {
                if row["state"] == "idle" {
                    if let Some(outcome @ ("completed" | "failed" | "interrupted")) =
                        row["liveFacts"]["outcome"].as_str()
                    {
                        row["outcome"] = outcome.to_owned().into();
                    }
                }
                keep(
                    row,
                    &[
                        "id",
                        "source",
                        "title",
                        "titleHint",
                        "childCount",
                        "outcome",
                        "parentId",
                        "modelName",
                        "model",
                        "tokens",
                        "project",
                        "state",
                        "lastMessageAt",
                        "updatedAt",
                    ],
                );
            }
        }
        "history" => {
            keep(
                &mut v,
                &[
                    "messages",
                    "previousMessageCursor",
                    "nextMessageCursor",
                    "messagesPending",
                    "messageNotice",
                    "messagesTruncatedBefore",
                ],
            );
            if let Some(rows) = v["messages"].as_array_mut() {
                rows.retain(|m| {
                    (m["isPrompt"] == true || m["role"] == "assistant")
                        && m["text"].as_str().is_some_and(|t| !t.trim().is_empty())
                });
                for row in rows {
                    keep(row, &["id", "isPrompt", "timestamp", "text", "files"]);
                }
            }
        }
        "stats" => {
            keep(
                &mut v,
                &[
                    "totals",
                    "providers",
                    "buckets",
                    "sessionCount",
                    "generatedAt",
                ],
            );
            for row in v["providers"].as_array_mut().into_iter().flatten() {
                keep(row, &["name", "id", "selectedTokens", "tokens"]);
            }
            for row in v["buckets"].as_array_mut().into_iter().flatten() {
                keep(row, &["timestamp", "selectedTokens", "sessions"]);
            }
        }
        _ => return Value::Null,
    }
    v
}
