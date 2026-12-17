//! Codex Desktop stores public async cards separately from ordinary text.
//! Project only their display fields into chat. Never pass a tool object,
//! raw arguments, a call id, or an output record to the message renderer.
use super::*;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Notice {
    message: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Questions {
    questions: Vec<Question>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Question {
    title: String,
    options: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reply {
    question_item_id: String,
    question: String,
    answer: String,
}

fn public_words(p: &Value) -> Option<String> {
    if p["type"] != "function_call"
        || p["status"] != "completed"
        || !(p["channel"].is_null() || p["channel"] == "commentary" || p["channel"] == "final")
        || !(p["recipient"].is_null() || p["recipient"] == "all")
        || p["call_id"].as_str()?.is_empty()
    {
        return None;
    }
    let raw = p["arguments"].as_str()?;
    match p["name"].as_str()? {
        "send_message_to_user_async" => Some(serde_json::from_str::<Notice>(raw).ok()?.message),
        "request_user_input_async" => {
            let mut cards = Vec::new();
            for question in serde_json::from_str::<Questions>(raw).ok()?.questions {
                let mut lines = vec![question.title];
                if lines[0].trim().is_empty() {
                    return None;
                }
                for label in question.options.unwrap_or_default() {
                    lines.push(format!("- {label}"));
                }
                cards.push(lines.join("\n"));
            }
            Some(cards.join("\n\n"))
        }
        _ => None,
    }
}

pub(super) fn display_message(value: &Value, offset: u64) -> Option<Value> {
    let p = &value["payload"];
    let text = public_words(p)?;
    if text.trim().is_empty() {
        return None;
    }
    Some(json!({
        "type":"response_item", "timestamp":value["timestamp"],
        "payload":{"type":"message", "role":"assistant", "phase":"final_answer",
            "id":format!("async-{offset}"),
            "content":[{"type":"output_text","text":text}]}
    }))
}

/// Require the complete, typed envelope. A pasted snippet or a malformed
/// answer is still an ordinary user message, and must remain intact.
pub(super) fn display_reply(text: &str) -> Option<String> {
    let body = text
        .trim()
        .strip_prefix("<send_user_message_question_reply>")?
        .strip_suffix("</send_user_message_question_reply>")?;
    let mut pairs = Vec::new();
    let replies = if body.trim_start().starts_with('{') {
        vec![serde_json::from_str::<Reply>(body).ok()?]
    } else {
        serde_json::from_str::<Vec<Reply>>(body).ok()?
    };
    for row in replies {
        let (name, call, _): (String, String, u64) =
            serde_json::from_str(&row.question_item_id).ok()?;
        if name != "request_user_input_async"
            || call.is_empty()
            || row.question.trim().is_empty()
            || row.answer.trim().is_empty()
        {
            return None;
        }
        pairs.push(format!("{}\n→ {}", row.question, row.answer));
    }
    (!pairs.is_empty()).then(|| pairs.join("\n\n"))
}

#[cfg(test)]
mod tests {
    use super::super::TranscriptView;
    use super::*;

    #[test]
    fn approved_public_shapes_only_in_chat() {
        let async_call = |name: &str, args: Value| {
            json!({
                "type":"response_item", "timestamp":"2026-12-17T08:00:00Z",
                "payload":{"type":"function_call","status":"completed","call_id":"private-id",
                    "name":name,"arguments":args.to_string()}
            })
        };
        let ask = async_call(
            "request_user_input_async",
            json!({"questions":[{"title":"选一个？","options":["甲","乙"]},{"title":"补充说明"}]}),
        );
        let alert = async_call("send_message_to_user_async", json!({"message":"需要确认"}));
        for progress in [false, true] {
            let chat = TranscriptView::new("codex", true).with_progress(progress);
            for (record, text) in [
                (&ask, "选一个？\n- 甲\n- 乙\n\n补充说明"),
                (&alert, "需要确认"),
            ] {
                let row = chat.entry(record, chat.read(record, 6).pop().unwrap());
                assert_eq!(row["text"], text);
                assert_eq!(row["role"], "assistant");
                assert_eq!(row["timestamp"], record["timestamp"]);
                assert!(!row.to_string().contains("private-id"));
                assert!(row["toolCall"].is_null());
            }
            let mut hidden = alert.clone();
            hidden["payload"]["channel"] = json!("analysis");
            let mut failed = ask.clone();
            failed["payload"]["status"] = json!("failed");
            for bad in [
                hidden,
                failed,
                async_call("exec", json!({"message":"private"})),
                async_call(
                    "send_message_to_user_async",
                    json!({"message":"private","other":"hidden"}),
                ),
                async_call("request_user_input_async", json!({"questions":[]})),
            ] {
                assert!(chat.read(&bad, 0).is_empty());
            }
        }
        let full = TranscriptView::new("codex", false);
        assert!(full.entry(&ask, full.read(&ask, 0).pop().unwrap())["toolCall"].is_object());
    }

    #[test]
    fn question_echoes_pair_the_exact_question_with_each_answer() {
        let answer = |i, words: &str| {
            json!({"questionItemId":json!(["request_user_input_async","call_012",i]).to_string(),
            "question":format!("问题{i}"),"answer":words})
        };
        let raw = format!(
            "<send_user_message_question_reply>\n{}\n</send_user_message_question_reply>",
            json!([answer(0, "选择乙"), answer(1, "可以输入\n第二行")])
        );
        let msg = json!({"type":"response_item","payload":{"type":"message","role":"user",
            "content":[{"type":"input_text","text":raw}]}});
        let chat = TranscriptView::new("codex", true);
        let row = chat.read(&msg, 30).pop().unwrap();
        assert!(row.is_prompt);
        assert_eq!(
            row.text.as_deref(),
            Some("问题0\n→ 选择乙\n\n问题1\n→ 可以输入\n第二行")
        );
        assert!(display_reply(&format!("示例: {raw}")).is_none());
        assert!(display_reply(&raw.replace("request_user_input_async", "arbitrary")).is_none());
        assert!(display_reply(&raw.replace("选择乙", "")).is_none());
    }
}
