//! Routes explicitly chosen by the person, through the same queue,
//! pass limit, addressing and receipts as an agent's MCP call.
use super::*;
impl Messaging {
    pub fn desk_traffic(&self, host: &Host<'_>) -> Value {
        let preferences = Preferences::read(&host.snapshot["settings"]);
        let messages=self.journal.messages().rev().take(100).map(|m|json!({
     "from":m.from,"to":m.to,"sentAtMs":m.sent_at_ms,"state":m.state,"reason":m.reason,"kind":m.kind,
     "id":m.id,"pass":m.count,"replyTo":m.reply_to,"repliedBy":m.replied_by,
    })).collect::<Vec<_>>();
        json!({"enabled":preferences.enabled,"limit":preferences.limit,"requiresReply":!preferences.require_reply && !preferences.as_user,"messages":messages})
    }
    pub fn desk_relay(
        &mut self,
        host: &Host<'_>,
        from: &UserTarget,
        to: &UserTarget,
        text: &str,
        ask: bool,
        now: i64,
    ) -> Result<Value> {
        let (
            UserTarget::Session {
                client: source,
                session_id: origin,
            },
            UserTarget::Session {
                client: dest,
                session_id: target,
            },
        ) = (from, to)
        else {
            return Err("请选择两个已有会话".into());
        };
        self.preferences = Preferences::read(&host.snapshot["settings"]);
        let lang = language(host.snapshot);
        if !self.preferences.enabled {
            return Ok(refused(&words::off(lang)));
        }
        let extras = self.live_extras(host);
        self.sync_targets(host, &extras);
        for (client, id) in [(source, origin), (dest, target)] {
            if !USER_CLIENTS.contains(&client.as_str())
                || self.user_client_off(client, host.snapshot, lang).is_some()
                || !find_in_any(host.snapshot, &extras, client, id).is_some_and(|s| {
                    s["source"] == client.as_str()
                        && s["id"] == id.as_str()
                        && s["parentId"].is_null()
                })
            {
                return Err("会话已不可用，请重新选择来源和目标".into());
            }
        }
        let caller = Caller {
            client: source.clone(),
            session_id: origin.clone(),
            turn_id: None,
        };
        let args = json!({"to":target, "text":format!("【用户通过 Agent HUD 控制台转交】\n{text}"),"require_reply":ask});
        self.send(&caller, &args, host, &extras, now, Some(dest))
    }
}
