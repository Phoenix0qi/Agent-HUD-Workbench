//! The project picker is independent of session pagination and activity.
//! A known folder is not a chat. Never fabricate a log, day or token count.
use super::super::{pagination::preview_project_key as key, ClientProjects};
use super::*;

pub(super) fn option(params: &Value, name: &str) -> Result<bool, String> {
    params
        .get(name)
        .map(|v| {
            v.as_bool()
                .ok_or_else(|| format!("{name} must be a boolean"))
        })
        .transpose()
        .map(|v| v.unwrap_or(false))
}

pub(super) struct Filters<'a> {
    source: Option<&'a str>,
    source_filter: Option<HashSet<String>>,
    wanted: Option<Option<String>>,
    project_filter: Option<HashSet<String>>,
}

impl<'a> Filters<'a> {
    pub(super) fn parse(params: &'a Value, clients: &ClientProjects) -> Result<Self, String> {
        let source = params
            .get("source")
            .map(|v| v.as_str().ok_or("source must be a string"))
            .transpose()?;
        let project = params.get("project");
        if project.is_some_and(|v| !v.is_null() && !v.is_string()) {
            return Err("project must be a string or null".into());
        }
        fn strings(params: &Value, key: &str) -> Result<Option<HashSet<String>>, String> {
            params
                .get(key)
                .map(|value| {
                    let values = value
                        .as_array()
                        .ok_or_else(|| format!("{key} must be an array of strings"))?;
                    if values.len() > 512 {
                        return Err(format!("{key} has too many values"));
                    }
                    values
                        .iter()
                        .map(|value| {
                            value
                                .as_str()
                                .map(str::to_owned)
                                .ok_or_else(|| format!("{key} must be an array of strings"))
                        })
                        .collect()
                })
                .transpose()
        }
        let source_filter = strings(params, "sources")?;
        let project_filter = strings(params, "projects")?;
        let normalize = |id: &str| key(&clients.filter(id));
        let wanted = project.map(|project| project.as_str().map(normalize));
        let project_filter = project_filter.map(|projects| {
            projects
                .iter()
                .map(|entry| normalize(entry))
                .collect::<HashSet<_>>()
        });

        Ok(Self {
            source,
            source_filter,
            wanted,
            project_filter,
        })
    }
    pub(super) fn matches(&self, source: &str, project: Option<&str>) -> bool {
        if self.source.is_some_and(|s| s != source)
            || self
                .source_filter
                .as_ref()
                .is_some_and(|sources| !sources.contains(source))
        {
            return false;
        }
        if self.wanted.is_none() && self.project_filter.is_none() {
            return true;
        }
        let id = project.map(key);
        self.wanted.as_ref().is_none_or(|wanted| *wanted == id)
            && self
                .project_filter
                .as_ref()
                .is_none_or(|set| set.contains(id.as_deref().unwrap_or(projects::UNASSIGNED)))
    }

    pub(super) fn catalog(&self, core: &AgentHudCore, search: &str, with_sessions: bool) -> Value {
        let clients = &core.session_projects;
        let mut entries = BTreeMap::new();
        let mut add = |source: &str, root: &str, label: &str, updated: i64| {
            if !self.matches(source, Some(root))
                || (!search.is_empty()
                    && ![source, root, label]
                        .iter()
                        .any(|text| row::search_key(text).contains(search)))
            {
                return;
            }
            entries
                .entry((source.to_owned(), key(root)))
                .or_insert_with(|| {
                    (
                        updated,
                        json!({
                            "source":source,"root":root,"label":label,"updatedAtMs":updated
                        }),
                    )
                });
        };
        for (source, root, label, updated) in clients.roots() {
            add(source, root, label, updated);
        }
        // Only the local new-chat picker also wants historical folders, not
        // just the last ten. These are existing root sessions, never workers.
        if with_sessions {
            for log in core.listed_sessions() {
                if log.live.parent_id.is_some() || core.is_claude_project_worker(log) {
                    continue;
                }
                if let Some(project) = clients.id(log) {
                    add(
                        &log.source,
                        &project,
                        clients.label(log).unwrap_or_default(),
                        0,
                    );
                }
            }
        }
        let mut rows = entries.into_values().collect::<Vec<_>>();
        rows.sort_by_key(|item| std::cmp::Reverse(item.0));
        Value::Array(rows.into_iter().map(|(_, r)| r).collect())
    }
}
