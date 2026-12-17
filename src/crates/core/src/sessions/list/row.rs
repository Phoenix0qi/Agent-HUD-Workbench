use super::*;
use crate::naming::session_title;
use sha2::{Digest, Sha256};

pub(super) enum Row<'a> {
    Log(&'a LogHead),
    Extra(Value),
}

/// Chinese titles are often entered with or without spaces at a script
/// boundary. Fold whitespace for matching only. Paths and titles shown to
/// the user, and the exact source/project filters, keep their original text.
pub(super) fn search_key(value: &str) -> String {
    let mut key = value.to_lowercase();
    key.retain(|ch| !ch.is_whitespace());
    key
}

impl Row<'_> {
    pub(super) fn message_at(&self) -> Option<i64> {
        match self {
            Self::Log(log) => log.last_message_at(),
            Self::Extra(v) => v["lastMessageAt"]
                .as_str()
                .or(v["updatedAt"].as_str())
                .and_then(metering::date_ms),
        }
    }

    pub(super) fn identity(&self) -> (&str, &str, &str) {
        match self {
            Self::Log(log) => (&log.source, &log.id, log.path.to_str().unwrap_or("")),
            Self::Extra(v) => (
                v["source"].as_str().unwrap_or(""),
                v["id"].as_str().unwrap_or(""),
                "",
            ),
        }
    }

    pub(super) fn title<'a>(&'a self, projection: Option<&'a UsageProjection>) -> &'a str {
        match self {
            Self::Log(log) => projection
                .and_then(|p| p.titles.get(&log.id))
                .unwrap_or(&log.title),
            Self::Extra(v) => v["title"].as_str().unwrap_or(""),
        }
    }

    pub(super) fn matches_search(
        &self,
        search: &str,
        title: &str,
        project: &str,
        label: Option<&String>,
        hint: Option<&str>,
    ) -> bool {
        let has = |text: &str| search_key(text).contains(search);
        if [Some(title), Some(project), label.map(String::as_str), hint]
            .into_iter()
            .flatten()
            .any(has)
        {
            return true;
        }
        match self {
            Self::Log(log) => {
                [
                    Some(log.id.as_str()),
                    Some(&log.source),
                    Some(&log.title),
                    Some(&log.model),
                    log.cwd.as_deref(),
                    agent_hud_agents::by_id(&log.source).map(|agent| agent.name),
                    crate::naming::clients::client_name(&log.source, log.client.as_deref())
                        .as_deref(),
                ]
                .into_iter()
                .flatten()
                .any(has)
                    || (!log.model.is_empty()
                        && has(&crate::naming::model_names::consumer_name(&format!(
                            "{}-model:{}",
                            log.source, log.model
                        ))))
            }
            Self::Extra(v) => ["id", "source", "model", "cwd", "project", "client"]
                .iter()
                .any(|key| v[*key].as_str().is_some_and(has)),
        }
    }

    /// These fields already exist in the lightweight index or in process
    /// memory. Never open a transcript or write a second copy of its text.
    fn contexts(&self, title: &str) -> Vec<String> {
        let candidates = match self {
            Self::Log(log) => [
                Some(log.title.as_str()),
                log.live.turns.back().and_then(|t| t.message.as_deref()),
            ],
            Self::Extra(v) => [v["summary"].as_str(), v["liveFacts"]["message"].as_str()],
        };
        candidates
            .into_iter()
            .flatten()
            .filter_map(session_title::from_prompt)
            .filter(|s| {
                !s.eq_ignore_ascii_case(title.trim())
                    && !s.starts_with("# AGENTS.md")
                    && !s.starts_with("```")
                    && !s.chars().any(char::is_control)
            })
            .collect()
    }

    /// Independent of the list order, clock and the machine's directory paths.
    fn fingerprint(&self) -> String {
        let (source, id, _) = self.identity();
        let mut digest = Sha256::new();
        digest.update(source.as_bytes());
        digest.update([0]);
        digest.update(id.as_bytes());
        format!("{:x}", digest.finalize())
    }
}

/// Resolve duplicate titles before search, state filtering and paging, so a
/// row keeps its hint even when its namesake is on another page or hidden.
pub(super) fn title_hints(
    rows: &[(Row<'_>, Option<String>)],
    projection: Option<&UsageProjection>,
) -> Vec<Option<String>> {
    let mut groups = HashMap::<(String, String), Vec<usize>>::new();
    for (i, (row, project)) in rows.iter().enumerate() {
        let project = super::super::pagination::preview_project_key(
            project.as_deref().unwrap_or(projects::UNASSIGNED),
        );
        groups
            .entry((project, row.title(projection).trim().to_lowercase()))
            .or_default()
            .push(i);
    }
    let mut hints = vec![None; rows.len()];
    for indices in groups.values().filter(|g| g.len() > 1) {
        let mut counts = HashMap::<String, usize>::new();
        let mut candidates = Vec::with_capacity(indices.len());
        for &i in indices {
            let words = rows[i].0.contexts(rows[i].0.title(projection));
            for key in words
                .iter()
                .map(|s| s.to_lowercase())
                .collect::<HashSet<_>>()
            {
                *counts.entry(key).or_default() += 1;
            }
            candidates.push(words);
        }
        // A stable short token only when context is missing or repeats. Extend
        // the eight-character prefix if it coincides within this project/title.
        let mut ids = Vec::new();
        for (&i, words) in indices.iter().zip(candidates) {
            if let Some(text) = words.iter().find(|s| counts[&s.to_lowercase()] == 1) {
                hints[i] = Some(text.clone());
            } else {
                hints[i] = words.into_iter().next();
                ids.push((rows[i].0.fingerprint(), i));
            }
        }
        ids.sort_unstable();
        for (n, (digest, i)) in ids.iter().enumerate() {
            let mut len = 8;
            while len < digest.len()
                && [n.checked_sub(1).and_then(|p| ids.get(p)), ids.get(n + 1)]
                    .into_iter()
                    .flatten()
                    .any(|(other, _)| other[..len] == digest[..len])
            {
                len += 1;
            }
            let short = &digest[..len];
            hints[*i] = Some(match hints[*i].take() {
                Some(text) => format!("#{short} · {text}"),
                None => format!("#{short}"),
            });
        }
    }
    hints
}
