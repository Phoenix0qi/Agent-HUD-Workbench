//! Read-only recipient checks shared by the agent journal and desktop chat.
use super::*;

pub(crate) struct Availability<'a> {
    pub preferences: &'a Preferences,
    pub places: &'a Places,
    pub clients: &'a LocalClients,
    pub allow_codex_wake: bool,
}

impl Availability<'_> {
    pub fn check(
        &self,
        client: &str,
        id: &str,
        loaded: bool,
        rows: (&Value, &Value),
        language: Language,
    ) -> (Value, String) {
        match client {
            "claude" if !self.preferences.claude => (json!(false), CLAUDE_MESSAGES_OFF.into()),
            "claude" if loaded => (json!(true), words::claude_ready(language)),
            "claude" => (json!(false), words::claude_not_loaded(language)),
            "deepseek" if !self.preferences.deepseek => {
                (json!(false), DEEPSEEK_MESSAGES_OFF.into())
            }
            "deepseek" if loaded => (json!(true), words::deepseek_ready(language)),
            "deepseek" => (json!(false), words::deepseek_not_loaded(language)),
            "antigravity" => (Value::Null, words::antigravity_waits(language)),
            // Pi and OpenCode: Agent HUD's observer in the client takes it.
            _ if Provider::parse(client).is_some_and(Provider::uses_observer) => {
                let name = words::client_name(client);
                if Provider::parse(client).is_some_and(|p| self.clients.hook_waiting(p, id)) {
                    (json!(true), words::observer_ready(language, name))
                } else {
                    (Value::Null, words::observer_closed(language, name))
                }
            }
            _ if Provider::parse(client).is_some_and(Provider::uses_hook_channel) => {
                let waiting = Provider::parse(client)
                    .is_some_and(|provider| self.clients.hook_waiting(provider, id));
                super::listing::hook_reachable(client, rows, waiting, language)
            }
            // With neither a command line nor the shared daemon, nothing
            // can queue it, even into a thread an app has open.
            _ if !self.places.codex_command
                && !self
                    .places
                    .codex_data
                    .join("app-server-control/app-server-control.sock")
                    .exists() =>
            {
                (json!(false), words::codex_no_command(language))
            }
            _ if delivery::codex_thread_open(&self.places.codex_data, id) => {
                (json!(true), words::codex_open(language))
            }
            _ if self.allow_codex_wake
                && delivery::codex_desktop_installed(&self.places.applications) =>
            {
                (json!(true), words::codex_wakes(language))
            }
            _ => (Value::Null, words::codex_waits(language)),
        }
    }
}
