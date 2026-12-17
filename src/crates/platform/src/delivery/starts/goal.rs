//! Explicit HUD goal mutations are independent of queuing a turn. Never
//! interpret slash commands coming from MCP, web or another client as goals.
use super::*;
use crate::delivery::process::StdioServer;
use serde_json::json;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GoalResult {
    Set,
    Unchanged,
    HasGoal,
    Owned,
    Missing,
}

fn matches_goal(value: &Value, id: &str, objective: &str) -> bool {
    value["threadId"] == id && value["objective"] == objective && value["status"] == "active"
}

fn ensure_goal(
    thread: &str,
    objective: &str,
    mut rpc: impl FnMut(&str, Value, bool) -> Result<Value>,
) -> Result<GoalResult> {
    // Require an explicit null. Unsupported/unknown shapes must not allow
    // replacing an existing goal. Never clear, resume, or replace one here.
    let current = rpc("thread/goal/get", json!({"threadId":thread}), false)?;
    match current.get("goal") {
        Some(Value::Null) => (),
        Some(goal) if matches_goal(goal, thread, objective) => return Ok(GoalResult::Unchanged),
        Some(Value::Object(_)) => return Ok(GoalResult::HasGoal),
        _ => return Err(Failure::Protocol("Codex thread/goal/get".into())),
    }
    let response = match rpc(
        "thread/goal/set",
        json!({
            "threadId":thread, "objective":objective, "origin":"user","status":"active"
        }),
        true,
    ) {
        Err(Failure::Rejected(reason)) if reason.contains("already has an active writer") => {
            return Ok(GoalResult::Owned)
        }
        result => result?,
    };
    if !matches_goal(&response["goal"], thread, objective) {
        return Err(Failure::AcceptanceUncertain);
    }
    let confirmed = rpc("thread/goal/get", json!({"threadId":thread}), false)
        .map_err(|_| Failure::AcceptanceUncertain)?;
    if !matches_goal(&confirmed["goal"], thread, objective) {
        return Err(Failure::AcceptanceUncertain);
    }
    Ok(GoalResult::Set)
}

impl SessionStarts {
    /// The user has requested a goal on an existing indexed thread. Use
    /// Codex's own app-server and respect the writer lock held by a client.
    pub fn set_hud_goal(&self, thread: &str, objective: &str) -> Result<GoalResult> {
        let data = &self.config.codex_data;
        if !valid_uuid(thread) || !codex::thread_active(data, thread) {
            return Ok(GoalResult::Missing);
        }
        if codex::thread_open(data, thread) {
            return Ok(GoalResult::Owned);
        }
        if objective.trim().is_empty() || objective.len() > 1024 * 1024 {
            return Err(Failure::InvalidInput("Invalid Codex goal".into()));
        }
        let exe = self
            .config
            .codex_executable
            .as_ref()
            .ok_or_else(|| Failure::Unavailable("Codex executable".into()))?;
        let mut server = StdioServer::open(
            exe,
            data,
            &environment(&self.config),
            Duration::from_secs(10),
        )?;
        let reply = ensure_goal(thread, objective, |method, params, write| {
            if write {
                server.mutation(method, params)
            } else {
                server.request(method, params)
            }
        });
        server.finish();
        reply
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn set_once_and_read_back_without_submitting_a_turn() {
        let mut calls = Vec::new();
        let result = ensure_goal("a", "青山\n白云", |method, params, write| {
            assert_eq!(params["threadId"], "a");
            calls.push(method.to_owned());
            match calls.len() {
                1 => {
                    assert!(!write);
                    Ok(json!({"goal":null}))
                }
                2 => {
                    assert!(write);
                    assert_eq!(
                        params,
                        json!({"threadId":"a","objective":"青山\n白云","status":"active","origin":"user"})
                    );
                    Ok(json!({"goal":params}))
                }
                3 => {
                    assert!(!write);
                    Ok(json!({"goal":{"threadId":"a","objective":"青山\n白云","status":"active"}}))
                }
                _ => panic!("unexpected RPC"),
            }
        });
        assert_eq!(result, Ok(GoalResult::Set));
        assert_eq!(
            calls,
            ["thread/goal/get", "thread/goal/set", "thread/goal/get"]
        );
    }
    #[test]
    fn refuse_overwrite_and_unknown_state() {
        for (prior, result) in [
            (
                json!({"goal":{"threadId":"x","objective":"same","status":"active"}}),
                Ok(GoalResult::Unchanged),
            ),
            (
                json!({"goal":{"threadId":"x","objective":"old","status":"active"}}),
                Ok(GoalResult::HasGoal),
            ),
            (
                json!({"goal":{"threadId":"x","objective":"same","status":"paused"}}),
                Ok(GoalResult::HasGoal),
            ),
            (
                json!({}),
                Err(Failure::Protocol("Codex thread/goal/get".into())),
            ),
        ] {
            assert_eq!(
                ensure_goal("x", "same", |method, _, write| {
                    assert_eq!(method, "thread/goal/get");
                    assert!(!write);
                    Ok(prior.clone())
                }),
                result
            );
        }
    }
    #[test]
    fn writer_conflict_or_lost_acknowledgment_never_retries() {
        for n in 0..4 {
            let mut writes = 0;
            let reply = ensure_goal("x", "test", |_, params, write| {
                if write {
                    writes += 1;
                    match n {
                        0 => Err(Failure::Rejected("already has an active writer".into())),
                        1 => Err(Failure::AcceptanceUncertain),
                        2 => Ok(json!({"goal":null})),
                        _ => Ok(json!({"goal":params})),
                    }
                } else if writes == 0 {
                    Ok(json!({"goal":null}))
                } else {
                    Err(Failure::TimedOut)
                }
            });
            assert_eq!(writes, 1);
            assert_eq!(
                reply,
                if n == 0 {
                    Ok(GoalResult::Owned)
                } else {
                    Err(Failure::AcceptanceUncertain)
                }
            );
        }
    }
}
