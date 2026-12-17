//! Native composers need start destinations even while the journal is busy
//! checking other sessions or waiting for a client. Share the same senders,
//! never the journal, mutable preferences or the live reply target list.
use super::hud::{goal_command, local, new_goal_refusal};
use super::*;
use agent_hud_core::l10n::tr_in;
use delivery::{Failure, StartOffer};

impl Preferences {
    /// Why the window does not offer `client` now, if it does not: the person
    /// turned the agent off in Agent HUD, or its own "Send messages" switch
    /// (Claude Code's and DeepSeek Harness's).
    pub(super) fn user_client_off(
        &self,
        client: &str,
        snapshot: &Value,
        language: Language,
    ) -> Option<String> {
        if !agent_on(snapshot, client) {
            return Some(words::client_off(language, client));
        }
        match client {
            "claude" if !self.claude => Some(CLAUDE_MESSAGES_OFF.into()),
            "deepseek" if !self.deepseek => Some(DEEPSEEK_MESSAGES_OFF.into()),
            _ => None,
        }
    }
}

impl UserChat {
    pub fn hud_targets(&self, host: &Host<'_>) -> Value {
        self.targets(host, true)
    }

    pub(super) fn targets(&self, host: &Host<'_>, hud: bool) -> Value {
        let prefs = Preferences::read(&host.snapshot["settings"]);
        let lang = language(host.snapshot);
        let (offers, pending) = self.offers_for_user(host, hud);
        let starts = offers
            .into_iter()
            .filter(|offer| {
                USER_CLIENTS.contains(&offer.provider.as_str())
                    && prefs
                        .user_client_off(offer.provider.as_str(), host.snapshot, lang)
                        .is_none()
            })
            .map(|offer| {
                json!({
                    "client": offer.provider.as_str(),
                    "folders": offer.folders,
                    "withoutFolder": offer.without_folder,
                })
            })
            .collect::<Vec<_>>();
        let mut result = json!({"sessions": [], "starts": starts});
        if pending {
            result["catalogPending"] = Value::Bool(true);
        }
        result
    }

    fn offers_for_user(&self, host: &Host<'_>, hud: bool) -> (Vec<StartOffer>, bool) {
        let mut offers = self.starts.offers_for(
            host.snapshot["sessions"]
                .as_array()
                .map_or(&[], Vec::as_slice),
        );
        if !hud {
            return (offers, false);
        }
        // Read the catalog again on submit, even if the UI has retained a
        // stale directory. Never add a path received from the renderer.
        let Ok(result) = (host.query)(
            "sessions",
            json!({
                "projectCatalogOnly":true,"includeSessionProjects":true
            }),
        ) else {
            return (offers, true);
        };
        for project in result["projectCatalog"].as_array().into_iter().flatten() {
            let (Some(source), Some(root)) = (project["source"].as_str(), project["root"].as_str())
            else {
                continue;
            };
            let Some(offer) = offers
                .iter_mut()
                .find(|offer| offer.provider.as_str() == source)
            else {
                continue;
            };
            if !offer.folders.iter().any(|s| s == root)
                && self.starts.hud_project_available(offer.provider, root)
            {
                offer.folders.push(root.to_owned());
            }
        }
        (offers, false)
    }

    pub fn hud_create_project(&self, host: &Host<'_>, folder: &str, label: &str) -> Result<Value> {
        let language = language(host.snapshot);
        let explain = |zh, en| local(language, zh, en).to_owned();
        if let Some(reason) = Preferences::read(&host.snapshot["settings"]).user_client_off(
            "codex",
            host.snapshot,
            language,
        ) {
            return Err(reason);
        }
        let folder = folder.trim();
        let label = label.trim();
        let catalog =
            (host.query)("sessions", json!({"projectCatalogOnly":true})).map_err(|_| {
                tr_in(
                    language,
                    "The project catalog is unavailable. No project was created. Please try again.",
                )
            })?;
        if catalog["projectCatalog"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|project| {
                project["source"] == "codex"
                    && project["root"]
                        .as_str()
                        .is_some_and(|root| self.starts.same_codex_root(root, folder))
            })
        {
            return Err(explain(
                "该目录已有项目，请直接在项目内新建会话。",
                "This folder is already a project.",
            ));
        }
        self.starts
            .hud_create_codex_project(folder, label)
            .map_err(|error| match error {
                Failure::IdentityConflict => explain(
                    "该目录已有项目，请直接在项目内新建会话。",
                    "This folder is already a project.",
                ),
                Failure::InvalidInput(_) => explain(
                    "请填写项目名称，并选择本机已经存在的文件夹。",
                    "Enter a project name and an existing local folder.",
                ),
                Failure::AcceptanceUncertain => explain(
                    "请先在 Codex 的项目列表里核对是否已经创建。",
                    "Check the Codex project list before trying again.",
                ),
                _ => explain(
                    "无法通过 Codex 创建项目，请确认客户端可用且支持项目。",
                    "Codex could not create the project. Check project support in the client.",
                ),
            })
    }

    pub fn hud_start(
        &self,
        client: &str,
        folder: &str,
        text: &str,
        host: &Host<'_>,
        now: i64,
    ) -> Result<Value> {
        self.send(client, folder, text, host, now, true)
    }

    pub(super) fn send(
        &self,
        client: &str,
        folder: &str,
        text: &str,
        host: &Host<'_>,
        now: i64,
        hud: bool,
    ) -> Result<Value> {
        let language = language(host.snapshot);
        if let Some(reason) = check_text(text, language) {
            return Ok(refused(&reason));
        }
        if hud && goal_command(text).is_some() {
            return Ok(new_goal_refusal(language));
        }
        if !USER_CLIENTS.contains(&client) {
            return Ok(refused(&words::other_client(language)));
        }
        if let Some(reason) = Preferences::read(&host.snapshot["settings"]).user_client_off(
            client,
            host.snapshot,
            language,
        ) {
            return Ok(refused(&reason));
        }
        let provider = provider(client);
        let (offers, pending) = self.offers_for_user(host, hud && !folder.is_empty());
        let Some(offer) = offers.iter().find(|offer| offer.provider == provider) else {
            return Ok(refused(&if client == "deepseek" {
                words::deepseek_cannot_start(language)
            } else {
                words::cannot_start(language, client)
            }));
        };
        let offered = if folder.is_empty() {
            offer.without_folder
        } else {
            offer.folders.iter().any(|known| known == folder)
        };
        if !offered && pending {
            return Ok(refused(&tr_in(
                language,
                "The project list is updating. Nothing was sent. Try again shortly.",
            )));
        }
        if !offered {
            return Ok(refused(&words::folder(language, folder, &offer.folders)));
        }
        let request = StartRequest {
            provider,
            request_id: uuid::Uuid::new_v4().to_string(),
            text: text.to_owned(),
            folder: folder.to_owned(),
            title: Some(title_of(text)),
            model: None,
        };
        let receipt = if hud {
            self.starts.start_hud_with(request, &offers)
        } else {
            self.starts.start_with(request, &offers)
        };
        Ok(match receipt {
            Ok(receipt) => {
                self.clients
                    .started(&receipt, &Surface::new(Category::Desktop, AGENT_HUD), now);
                if receipt.handoff_pending {
                    (self.follow)(receipt.clone());
                }
                let state = match receipt.state.as_str() {
                    "started" => "started",
                    "uncertain" => "uncertain",
                    _ => "refused",
                };
                if state != "refused" {
                    let newcomer = Party {
                        client: client.to_owned(),
                        session_id: receipt.session_id.clone().unwrap_or_default(),
                        title: None,
                    };
                    (self.fly)(person_flight(&newcomer, true));
                }
                json!({
                    "state": state,
                    "reason": receipt.reason.as_deref().map(plain),
                    "sessionId": receipt.session_id,
                })
            }
            Err(error) => refused(&plain(&error.to_string())),
        })
    }
}
