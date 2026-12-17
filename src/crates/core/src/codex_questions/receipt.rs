use super::{CLOSE, OPEN};
use serde_json::Value;

/// An accepted user reply in the original rollout. A message copied into any
/// other turn, an assistant quotation or an ordinary chat message is no receipt.
pub fn confirms_all(record: &Value, turn: &str, expected: &[(&str, &str, &str)]) -> bool {
    let item = &record["payload"];
    if record["type"] != "response_item"
        || item["type"] != "message"
        || item["role"] != "user"
        || item["internal_chat_message_metadata_passthrough"]["turn_id"] != turn
    {
        return false;
    }
    let Some([part]) = item["content"].as_array().map(Vec::as_slice) else {
        return false;
    };
    if part["type"] != "input_text" {
        return false;
    }
    let Some(body) = part["text"]
        .as_str()
        .and_then(|s| s.trim().strip_prefix(OPEN)?.strip_suffix(CLOSE))
    else {
        return false;
    };
    let Ok(payload) = serde_json::from_str::<Value>(body) else {
        return false;
    };
    let entries = match &payload {
        Value::Array(entries) => entries.as_slice(),
        Value::Object(_) => std::slice::from_ref(&payload),
        _ => return false,
    };
    !expected.is_empty()
        && expected.len() == entries.len()
        && expected
            .iter()
            .enumerate()
            .all(|(i, &(key, title, answer))| {
                !expected[..i].iter().any(|item| item.0 == key)
                    && entries.iter().any(|entry| {
                        entry["questionItemId"] == key
                            && entry["question"] == title
                            && entry["answer"] == answer
                    })
            })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn confirms(record: &Value, turn: &str, key: &str, title: &str, answer: &str) -> bool {
        confirms_all(record, turn, &[(key, title, answer)])
    }

    #[test]
    fn receipt_needs_the_same_turn_key_title_and_actual_answer() {
        let reply = json!({"questionItemId":"key","question":"Which?","answer":"青柠"});
        let wrap = |v: &Value| format!("{OPEN}\n{v}\n{CLOSE}");
        let mut record = json!({"type":"response_item","payload":{"type":"message","role":"user","internal_chat_message_metadata_passthrough":{"turn_id":"turn"},"content":[{"type":"input_text","text":wrap(&json!([reply]))}]}});
        let other = json!({"questionItemId":"second","question":"Extra?","answer":"yes"});
        let both = [("key", "Which?", "青柠"), ("second", "Extra?", "yes")];
        let mut group = record.clone();
        assert!(!confirms_all(&group, "turn", &both));
        group["payload"]["content"][0]["text"] = json!(wrap(&json!([other, reply])));
        assert!(confirms_all(&group, "turn", &both));
        assert!(!confirms_all(&group, "turn", &[both[0], both[0]]));
        assert!(!confirms_all(
            &group,
            "turn",
            &[both[0], ("second", "Extra?", "no")]
        ));
        let check = |record: &Value| confirms(record, "turn", "key", "Which?", "青柠");
        assert!(check(&record));
        assert!(!confirms(&record, "different", "key", "Which?", "青柠"));
        assert!(!confirms(&record, "turn", "stale", "Which?", "青柠"));
        assert!(!confirms(&record, "turn", "key", "Other?", "青柠"));
        assert!(!confirms(&record, "turn", "key", "Which?", "桂花"));
        record["payload"]["content"][0]["text"] = json!(wrap(&reply));
        assert!(check(&record));
        record["payload"]["role"] = json!("assistant");
        assert!(!check(&record));
        record["payload"]["role"] = json!("user");
        record["payload"]["content"][0]["text"] = json!(wrap(&json!([reply, reply])));
        assert!(!check(&record));
        record["payload"]["content"][0]["text"] = json!("青柠");
        assert!(!check(&record));
    }
}
