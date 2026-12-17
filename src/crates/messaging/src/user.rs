//! The person's own words from the HUD: what the clipboard window sends into
//! a Claude Code, Codex, Antigravity, DeepSeek Harness, Pi or OpenCode
//! session, or into a new one of any of them installed here. They go as the
//! person typed them (`PromptForm::Own`), with no label, no reply line and no
//! journal: the person reads the answer in the session itself. They do not
//! need agent messages switched on: the window offers each of these agents
//! the person has turned on in Agent HUD and, where it has one, whose own
//! "Send messages" switch is on (`user_client_off`); a Pi or OpenCode session
//! only while it is open in its client, where Agent HUD's observer hands the
//! words over. Words that go throw the paper plane from the person to the
//! session (`person_flight`).
use super::*;
mod hud;
mod replies;
mod starts;
use agent_hud_core::naming::surfaces::{Category, Surface, AGENT_HUD};
/// Immutable handles for native chat. They share delivery gates with MCP
/// without taking its journal lock or replacing its recipient projection.
pub struct UserChat {
    places: Places,
    starts: Arc<SessionStarts>,
    clients: Arc<LocalClients>,
    follow: Follow,
    fly: Fly,
}

impl UserChat {
    fn finish_reply(
        &self,
        receipt: delivery::Result<delivery::Receipt>,
        party: Party,
        surface: &Surface,
        now: i64,
    ) -> Value {
        let receipt = match receipt {
            Ok(receipt) => receipt,
            Err(delivery::Failure::AcceptanceUncertain) => return json!({"state":"uncertain"}),
            Err(error) => return refused(&plain(&error.to_string())),
        };
        self.clients.delivered(&receipt, surface, now);
        let steered = receipt.state == DeliveryState::Steered;
        let state = if steered {
            "taken"
        } else {
            delivered(receipt.state)
        };
        if matches!(state, "queued" | "taken" | "started") {
            (self.fly)(person_flight(&party, false));
        }
        let mut value = json!({
            "state":state, "reason":receipt.reason.as_deref().map(plain),
            "sessionId":party.session_id,
        });
        if steered {
            value["steered"] = json!(true);
        }
        value
    }
}

impl Messaging {
    pub fn user_chat(&self) -> UserChat {
        UserChat {
            places: self.places.clone(),
            starts: self.starts.clone(),
            clients: self.clients.clone(),
            follow: self.follow.clone(),
            fly: self.fly.clone(),
        }
    }
}

/// The clients the clipboard window sends to.
pub const USER_CLIENTS: [&str; 6] = [
    "claude",
    "codex",
    "antigravity",
    "deepseek",
    "pi",
    "opencode",
];

/// Where the person's words go: a session there is, or a new one of
/// `client` in `folder` (empty: a task folder of its own).
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum UserTarget {
    #[serde(rename_all = "camelCase")]
    Session { client: String, session_id: String },
    #[serde(rename_all = "camelCase")]
    New { client: String, folder: String },
}

impl Messaging {
    fn list_for_user(&mut self, host: &Host<'_>, hud: bool) -> Value {
        self.preferences = Preferences::read(&host.snapshot["settings"]);
        let extras = self.live_extras(host);
        self.sync_targets(host, &extras);
        let language = language(host.snapshot);
        let loaded = self.loaded();
        let offered = |client: &str| {
            USER_CLIENTS.contains(&client)
                && self
                    .user_client_off(client, host.snapshot, language)
                    .is_none()
        };
        let mut rows = sessions(host.snapshot)
            .chain(extras.iter())
            .filter(|session| offered(session["source"].as_str().unwrap_or("")))
            .filter_map(|session| {
                let id = session["id"].as_str().unwrap_or_default();
                let client = session["source"].as_str().unwrap_or_default();
                let (reachable, reason) =
                    self.reachable(client, id, &loaded, (session, host.snapshot), language);
                // A Pi or OpenCode session no running client holds would only
                // keep the words for an hour: not offered.
                if Provider::parse(client).is_some_and(Provider::uses_observer) && reachable != true
                {
                    return None;
                }
                let folder =
                    started_in(session).or_else(|| session["cwd"].as_str().map(Into::into));
                Some(json!({
                    "id": id,
                    "client": client,
                    "title": session["title"],
                    "folder": folder.as_deref().or(session["project"].as_str()),
                    // The folder as the start offers write it, to start a
                    // new session beside this one.
                    "startFolder": folder
                        .as_deref()
                        .and_then(|folder| self.starts.offered_folder(folder)),
                    "state": state(session),
                    "reachable": reachable,
                    "reason": reason,
                    "updatedAt": session["updatedAt"],
                }))
            })
            .collect::<Vec<_>>();
        rows.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
        let mut targets = self.user_chat().targets(host, hud);
        targets["sessions"] = Value::Array(rows);
        targets
    }

    pub(super) fn user_client_off(
        &self,
        client: &str,
        snapshot: &Value,
        language: Language,
    ) -> Option<String> {
        self.preferences.user_client_off(client, snapshot, language)
    }

    fn send_for_user(
        &mut self,
        target: &UserTarget,
        text: &str,
        host: &Host<'_>,
        now: i64,
        hud: bool,
    ) -> Result<Value> {
        self.preferences = Preferences::read(&host.snapshot["settings"]);
        match target {
            UserTarget::Session { client, session_id } => {
                if let Some(reason) = check_text(text, language(host.snapshot)) {
                    return Ok(refused(&reason));
                }
                let surface = Surface::new(Category::Desktop, AGENT_HUD);
                self.user_into(client, session_id, text, &surface, host, now)
            }
            UserTarget::New { client, folder } => {
                self.user_chat().send(client, folder, text, host, now, hud)
            }
        }
    }

    fn user_into(
        &mut self,
        client: &str,
        session_id: &str,
        text: &str,
        surface: &Surface,
        host: &Host<'_>,
        now: i64,
    ) -> Result<Value> {
        let language = language(host.snapshot);
        if !USER_CLIENTS.contains(&client) {
            return Ok(refused(&words::other_client(language)));
        }
        if let Some(reason) = self.user_client_off(client, host.snapshot, language) {
            return Ok(refused(&reason));
        }
        let extras = self.live_extras(host);
        self.sync_targets(host, &extras);
        let Some(session) = find_in_any(host.snapshot, &extras, client, session_id) else {
            return Ok(refused(&words::unknown(language)));
        };
        let id = session["id"].as_str().unwrap_or(session_id).to_owned();
        if let (Value::Bool(false), reason) = self.reachable(
            client,
            &id,
            &self.loaded(),
            (session, host.snapshot),
            language,
        ) {
            return Ok(refused(&reason));
        }
        let receipt = self.clients.send(SendRequest {
            provider: provider(client),
            session_id: id.clone(),
            request_id: message_id(),
            text: text.to_owned(),
            form: PromptForm::Own,
            // The clipboard and non-desktop clients always use the queue.
            operation: Operation::Enqueue,
            expected_turn_id: None,
            model: None,
        });
        Ok(self.user_chat().finish_reply(
            receipt,
            party_any(host.snapshot, &extras, client, &id),
            surface,
            now,
        ))
    }
}

/// A new session's title: the words' first line that says something, at
/// most 80 characters.
fn title_of(text: &str) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or_default();
    line.chars().take(80).collect()
}

/// The folder a Claude Code session was started in, which the window files
/// it under: a `cd` inside the session moves its cwd, but not its log, which
/// Claude keeps in a folder named after the start (every mark but letters
/// and digits as `-`). The cwd or the folder above it that has that name.
fn started_in(session: &Value) -> Option<String> {
    if session["source"] != "claude" {
        return None;
    }
    let cwd = session["cwd"].as_str()?;
    let named = std::path::Path::new(session["logPath"].as_str()?)
        .parent()?
        .file_name()?
        .to_str()?;
    let mark = |path: &str| -> String {
        path.chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect()
    };
    std::path::Path::new(cwd)
        .ancestors()
        .filter_map(|path| path.to_str())
        .find(|path| mark(path) == named)
        .map(Into::into)
}

#[cfg(test)]
mod user_tests;
