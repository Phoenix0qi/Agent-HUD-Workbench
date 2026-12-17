//! Select a flat page or a preview from every project in the ordered session index.
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::ops::Range;

pub(super) enum SessionPage<'a> {
    Flat {
        range: Range<usize>,
        ordinary: usize,
    },
    Projects {
        default: usize,
        limits: HashMap<&'a str, usize>,
        seen: HashMap<String, usize>,
    },
}

impl<'a> SessionPage<'a> {
    pub(super) fn from_query(params: &'a Value) -> Result<Self, String> {
        if let Some(default) = params.get("projectPreviewLimit") {
            let count = |v: &Value| {
                v.as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .filter(|n| *n > 0)
                    .ok_or("project preview counts must be positive integers")
            };
            let mut limits = HashMap::new();
            if let Some(overrides) = params.get("projectPreviewLimits") {
                for (key, value) in overrides
                    .as_object()
                    .ok_or("projectPreviewLimits must be an object")?
                {
                    limits.insert(key.as_str(), count(value)?);
                }
            }
            return Ok(Self::Projects {
                default: count(default)?,
                limits,
                seen: HashMap::new(),
            });
        }
        let offset = params
            .get("offset")
            .map(|v| v.as_u64().ok_or("offset must be a nonnegative integer"))
            .transpose()?
            .unwrap_or(0);
        let offset = usize::try_from(offset).map_err(|_| "offset is too large")?;
        let limit = params
            .get("limit")
            .map(|v| {
                v.as_u64()
                    .filter(|n| *n > 0)
                    .ok_or("limit must be positive")
            })
            .transpose()?
            .unwrap_or(100)
            .min(200) as usize;
        Ok(Self::Flat {
            range: offset..offset.saturating_add(limit),
            ordinary: 0,
        })
    }

    /// Select from the full chronological index before rendering the page.
    /// Keeping the day aggregates chronological is independent of pin ordering.
    pub(super) fn indices<'r>(
        &mut self,
        rows: impl Iterator<Item = (&'r str, &'r str, &'r str)>,
        sessions: &HashSet<(&str, &str)>,
        projects: &HashMap<String, usize>,
    ) -> Vec<usize> {
        let rows = rows.enumerate().map(|(index, (project, source, id))| {
            (index, project, sessions.contains(&(source, id)))
        });
        let choose = |(index, project, pinned)| self.includes(project, pinned).then_some(index);
        if projects.is_empty() {
            return rows.filter_map(choose).collect();
        }
        // Preserve activity order inside each bucket. Individually pinned rows
        // appear once, even when their project is also pinned.
        let remaining = projects.len() + 1;
        let mut buckets = vec![Vec::new(); remaining + 1];
        for row @ (_, project, pinned) in rows {
            let rank = if pinned {
                0
            } else {
                *projects
                    .get(&preview_project_key(project))
                    .unwrap_or(&remaining)
            };
            buckets[rank].push(row);
        }
        buckets.into_iter().flatten().filter_map(choose).collect()
    }

    fn includes(&mut self, project: &str, pinned: bool) -> bool {
        match self {
            Self::Flat { range, ordinary } => {
                if pinned {
                    return range.start == 0;
                }
                let in_range = range.contains(ordinary);
                *ordinary += 1;
                in_range
            }
            Self::Projects {
                default,
                limits,
                seen,
            } => {
                if pinned {
                    return true;
                }
                let key = preview_project_key(project);
                let limit = limits.get(key.as_str()).unwrap_or(default);
                let position = seen.entry(key).or_default();
                *position += 1;
                *position <= *limit
            }
        }
    }

    pub(super) fn next_offset(&self) -> Option<usize> {
        let Self::Flat { range, ordinary } = self else {
            return None;
        };
        (range.end < *ordinary).then_some(range.end)
    }
}

pub(super) fn pinned_sessions(params: &Value) -> Result<HashSet<(&str, &str)>, String> {
    let Some(value) = params.get("pinnedSessions") else {
        return Ok(HashSet::new());
    };
    value
        .as_array()
        .ok_or("pinnedSessions must be an array")?
        .iter()
        .map(|pin| {
            let field = |key: &str| {
                pin[key]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| format!("pinnedSessions needs a nonempty {key}"))
            };
            Ok((field("source")?, field("id")?))
        })
        .collect()
}

pub(super) fn pinned_projects(params: &Value) -> Result<HashMap<String, usize>, String> {
    let mut ranks = HashMap::new();
    if let Some(value) = params.get("pinnedProjects") {
        for project in value.as_array().ok_or("pinnedProjects must be an array")? {
            let id = project
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or("pinnedProjects needs nonempty project keys")?;
            let rank = ranks.len() + 1;
            ranks.entry(preview_project_key(id)).or_insert(rank);
        }
    }
    Ok(ranks)
}

/// Matches the project key used for HUD preferences in session-project-groups.ts.
/// Unix directories and opaque Claude project ids remain case sensitive.
pub(super) fn preview_project_key(id: &str) -> String {
    let mut path = id;
    let device = path.strip_prefix(r"\\?\");
    if let Some(tail) = device {
        path = tail;
    }
    let unc_device = device.is_some()
        && path
            .get(..4)
            .is_some_and(|s| s.eq_ignore_ascii_case(r"UNC\"));
    if unc_device {
        path = &path[4..];
    }
    let bytes = path.as_bytes();
    let separator = |c: u8| matches!(c, b'/' | b'\\');
    let unc = unc_device || (bytes.len() >= 2 && separator(bytes[0]) && separator(bytes[1]));
    let drive = bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && separator(bytes[2]);
    if !(unc || drive) {
        return path.to_owned();
    }
    let parts = path
        .split(['/', '\\'])
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>();
    format!(
        "{}{}",
        if unc { "//" } else { "" },
        parts.join("/").to_lowercase()
    )
}

#[cfg(test)]
#[test]
fn preview_keys_group_windows_aliases_and_preserve_case_sensitive_identifiers() {
    for (input, expected) in [
        (r"\\?\D:\Work\Example", "d:/work/example"),
        ("d:/Work/EXAMPLE/", "d:/work/example"),
        (r"\\?\unc\Host\Share\Folder", "//host/share/folder"),
        (r"\\HOST\share\Folder\", "//host/share/folder"),
        ("/Users/me/Case", "/Users/me/Case"),
        ("claude-project:AbC", "claude-project:AbC"),
    ] {
        assert_eq!(preview_project_key(input), expected);
    }
}
