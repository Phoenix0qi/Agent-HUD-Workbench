//! The tree is built before filtering and pagination, only over listed logs.
//! Child rows never change a project's root count or its token totals.
use super::*;

pub(super) fn session_project(target: &Value, cwd: Option<&str>) -> Option<String> {
    if target["kind"] == "claude-project-thread" {
        target["projectId"]
            .as_str()
            .map(|id| format!("claude-project:{id}"))
    } else {
        crate::projects::project_id(cwd)
    }
}

type Key<'a> = (&'a str, &'a str);

pub(super) struct Index<'a> {
    children: HashMap<Key<'a>, usize>,
}

impl<'a> Index<'a> {
    pub(super) fn new(logs: &[&'a LogHead]) -> Self {
        let mut children = logs
            .iter()
            .map(|l| ((l.source.as_str(), l.id.as_str()), 0))
            .collect::<HashMap<_, _>>();
        for log in logs {
            if let Some(id) = Self::parent(log) {
                if let Some(count) = children.get_mut(&(log.source.as_str(), id)) {
                    *count += 1;
                }
            }
        }
        Self { children }
    }

    fn parent(log: &LogHead) -> Option<&str> {
        log.live
            .parent_id
            .as_deref()
            .filter(|&id| !id.is_empty() && id != log.id)
    }

    pub(super) fn includes(&self, log: &LogHead, roots: bool, parent: Option<&str>) -> bool {
        let id = Self::parent(log);
        if let Some(parent) = parent {
            return id == Some(parent);
        }
        !roots || id.is_none_or(|id| !self.children.contains_key(&(log.source.as_str(), id)))
    }

    pub(super) fn annotate(&self, row: &mut Value) {
        let (Some(source), Some(id)) = (row["source"].as_str(), row["id"].as_str()) else {
            return;
        };
        if let Some(count) = self.children.get(&(source, id)).copied().filter(|n| *n > 0) {
            row["childCount"] = json!(count);
        }
    }
}
