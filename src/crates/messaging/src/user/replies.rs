//! Desktop replies operate on the exact row the user selected. Reading the
//! sidebar and checking a single recipient never update the global targets.
use super::*;
use agent_hud_core::l10n::tr_in;
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    time::SystemTime,
};

struct Recipients<'a> {
    chat: &'a UserChat,
    snapshot: &'a Value,
    prefs: Preferences,
    language: Language,
    plugins: HashMap<Provider, HashSet<String>>,
}

struct Route {
    reachable: Value,
    reason: String,
    steerable: bool,
    queueable: bool,
}

impl<'a> Recipients<'a> {
    fn new(chat: &'a UserChat, snapshot: &'a Value) -> Self {
        Self {
            chat,
            snapshot,
            prefs: Preferences::read(&snapshot["settings"]),
            language: language(snapshot),
            plugins: HashMap::new(),
        }
    }

    fn enabled(&self, client: &str) -> Result<()> {
        if !USER_CLIENTS.contains(&client) {
            return Err(words::other_client(self.language));
        }
        match self
            .prefs
            .user_client_off(client, self.snapshot, self.language)
        {
            Some(reason) => Err(reason),
            None => Ok(()),
        }
    }

    fn loaded(&mut self, client: &str, id: &str) -> bool {
        let provider = match client {
            "deepseek" => Provider::DeepSeek,
            "claude" => Provider::Claude,
            _ => return false,
        };
        self.plugins
            .entry(provider)
            .or_insert_with(|| {
                self.chat
                    .clients
                    .plugin_sessions(provider, SystemTime::now())
            })
            .contains(if provider == Provider::DeepSeek {
                id.strip_prefix("deepseek:").unwrap_or(id)
            } else {
                id
            })
    }

    /// The regular path uses the published row, including a running turn.
    /// Older conversations outside the compact snapshot require an exact,
    /// indexed root. Never take a thread identity supplied by the renderer
    /// as evidence of a local recipient.
    fn selected(
        &mut self,
        host: &Host<'_>,
        client: &str,
        id: &str,
    ) -> Result<Option<Cow<'a, Value>>> {
        if id.is_empty() || self.enabled(client).is_err() {
            return Ok(None);
        }
        let matches = |row: &Value| row["id"] == id && row["source"] == client;
        if let Some(row) = self.snapshot["sessions"]
            .as_array()
            .and_then(|rows| rows.iter().find(|r| matches(r)))
        {
            return Ok(root(row).then_some(Cow::Borrowed(row)));
        }
        match client {
            "codex" if delivery::codex_thread_active(&self.chat.places.codex_data, id) => {}
            "deepseek" if self.loaded(client, id) => {}
            _ => return Ok(None),
        }
        let detail = (host.query)(
            "session_detail",
            json!({"id":id, "source":client, "headOnly":true}),
        )?;
        let row = &detail["session"];
        Ok((matches(row) && root(row)).then(|| Cow::Owned(row.clone())))
    }

    fn route(&mut self, row: &Value, client: &str, id: &str) -> Route {
        let loaded = self.loaded(client, id);
        let (reachable, reason) = Availability {
            allow_codex_wake: delivery::CODEX_HUD_QUEUE_WAKES_DESKTOP,
            clients: &self.chat.clients,
            preferences: &self.prefs,
            places: &self.chat.places,
        }
        .check(client, id, loaded, (row, self.snapshot), self.language);
        let queueable =
            reachable != false && (!provider(client).uses_observer() || reachable == true);
        let steerable = state(row) == "running"
            && match client {
                "codex" => delivery::codex_thread_open(&self.chat.places.codex_data, id),
                "deepseek" => loaded && self.chat.clients.deepseek_takes_steer(id),
                _ => false,
            };
        if steerable {
            Route {
                reachable: json!(true),
                reason: words::steer_ready(self.language),
                steerable,
                queueable,
            }
        } else {
            Route {
                reachable: if queueable { reachable } else { json!(false) },
                reason,
                steerable,
                queueable,
            }
        }
    }

    fn summary(&mut self, row: &Value) -> Option<Value> {
        let client = row["source"].as_str()?;
        let id = row["id"].as_str()?;
        if !root(row) || self.enabled(client).is_err() {
            return None;
        }
        let route = self.route(row, client, id);
        Some(json!({
            "client":client, "id":id, "title":row["title"],
            "folder":row["cwd"].as_str().or(row["project"].as_str()),
            "startFolder":null, "updatedAt":row["updatedAt"], "state":state(row),
            "reachable":route.reachable, "reason":route.reason,
            "steerable":route.steerable, "queueable":route.queueable
        }))
    }
}

fn root(row: &Value) -> bool {
    row["parentId"].is_null() && row["archived"] != true
}

impl UserChat {
    /// Only for the visible native chat, after recipient validation.
    pub fn hud_queued_inputs(&self, id: &str) -> Option<Value> {
        delivery::codex_queued_inputs(&self.places.codex_data, id)
    }

    pub fn hud_recipients(&self, host: &Host<'_>, selected: Option<(&str, &str)>) -> Result<Value> {
        let mut check = Recipients::new(self, host.snapshot);
        let rows = if let Some((client, id)) = selected {
            check
                .selected(host, client, id)?
                .as_deref()
                .and_then(|row| check.summary(row))
                .into_iter()
                .collect::<Vec<_>>()
        } else {
            sessions(host.snapshot)
                .filter_map(|row| check.summary(row))
                .collect()
        };
        Ok(json!({"sessions":rows, "starts":[]}))
    }

    /// A user can explicitly queue for the next turn. Otherwise try the
    /// current turn only for a running recipient that accepts steering.
    /// Revalidate on submit, independently of any cached UI state.
    pub fn hud_send(
        &self,
        target: &UserTarget,
        text: &str,
        host: &Host<'_>,
        now: i64,
        queue_only: bool,
    ) -> Result<Value> {
        let (client, id) = match target {
            UserTarget::New { client, folder } => {
                return self.hud_start(client, folder, text, host, now)
            }
            UserTarget::Session { client, session_id } => (client.as_str(), session_id.as_str()),
        };
        let mut check = Recipients::new(self, host.snapshot);
        let language = check.language;
        if let Some(reason) = check_text(text, language) {
            return Ok(refused(&reason));
        }
        if let Err(reason) = check.enabled(client) {
            return Ok(refused(&reason));
        }
        let row = match check.selected(host, client, id) {
            Ok(Some(row)) => row,
            Ok(None) => return Ok(refused(&words::unknown(language))),
            Err(_) => {
                return Ok(refused(&tr_in(
                    language,
                    "Cannot verify this session right now. Try again shortly.",
                )))
            }
        };
        if let Some(objective) = hud::goal_command(text) {
            return Ok(self.hud_goal(client, id, objective, language));
        }
        let route = check.route(&row, client, id);
        let operation = if route.steerable && !queue_only {
            Operation::Steer
        } else if delivery::CODEX_NATIVE_IDLE_REPLY
            && !queue_only
            && route.queueable
            && client == "codex"
            && row["state"] == "idle"
            && row["clientId"] == "codex-desktop"
            && row["navigationTarget"]["id"] == id
            && matches!(
                row["navigationTarget"]["kind"].as_str(),
                Some("codex-thread" | "codexThread")
            )
            && delivery::codex_thread_open(&self.places.codex_data, id)
        {
            // An idle Desktop tab owns its live transcript. Let that exact
            // owner take the input, rechecking its current turn at send time.
            Operation::Automatic
        } else if route.queueable {
            Operation::Enqueue
        } else if queue_only && route.steerable {
            return Ok(refused(&words::codex_no_command(language)));
        } else {
            return Ok(refused(&route.reason));
        };
        let provider = provider(client);
        let target = SessionTarget {
            provider,
            session_id: id.into(),
            thread_id: (provider == Provider::Codex).then(|| id.into()),
            parent_id: None,
        };
        let request = SendRequest {
            provider,
            session_id: id.into(),
            request_id: message_id(),
            text: text.to_owned(),
            form: PromptForm::Own,
            operation,
            expected_turn_id: None,
            model: None,
        };
        let receipt = self.clients.send_to_selected(request, target);
        if let Ok(receipt) = &receipt {
            if (receipt.state == DeliveryState::Steered
                || (operation == Operation::Automatic && receipt.state == DeliveryState::Started))
                && receipt.turn_id.as_deref().is_none_or(|id| id.is_empty())
            {
                return Ok(json!({"state":"uncertain"}));
            }
            if matches!(
                receipt.state,
                DeliveryState::Failed | DeliveryState::Refused
            ) && receipt
                .reason
                .as_deref()
                .is_some_and(|r| r.contains(delivery::NO_TURN_TO_STEER))
            {
                return Ok(refused(&tr_in(
                    language,
                    "The turn has ended. Nothing was sent. Your draft is still here.",
                )));
            }
        }
        let party = Party {
            client: client.into(),
            session_id: id.into(),
            title: row["title"].as_str().map(str::to_owned),
        };
        let surface = Surface::new(Category::Desktop, AGENT_HUD);
        let key = receipt
            .as_ref()
            .ok()
            .filter(|r| client == "codex" && r.state == DeliveryState::Queued)
            .map(|r| r.client_request_id.clone());
        let waits_for_client = !delivery::CODEX_HUD_QUEUE_WAKES_DESKTOP
            && key.is_some()
            && !delivery::codex_thread_open(&self.places.codex_data, id);
        let mut result = self.finish_reply(receipt, party, &surface, now);
        if waits_for_client {
            result["reason"] = json!(words::codex_waits(language));
        }
        if let Some(key) = key {
            result["queueReceipt"] = json!(key);
        }
        Ok(result)
    }
}
