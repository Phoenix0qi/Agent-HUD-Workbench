//! Codex owns the project registry. Resolve primary roots using its public
//! app-server, and require the returned thread to match before queuing text.
use super::*;
use crate::delivery::{journal::digest, process::StdioServer};
use serde_json::json;

fn key(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let raw = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    if std::path::MAIN_SEPARATOR == '\\' {
        raw.replace('/', "\\").trim_end_matches('\\').to_lowercase()
    } else {
        raw.trim_end_matches('/').to_owned()
    }
}

fn find_project(
    folder: &Path,
    mut list: impl FnMut(Value) -> Result<Value>,
) -> Result<Option<String>> {
    let mut cursor = Value::Null;
    let mut found = None;
    let wanted = key(folder);
    for _ in 0..20 {
        let page = list(json!({"limit":100,"cursor":cursor}))?;
        let Some(projects) = page["data"].as_array() else {
            return Err(Failure::Protocol("Codex project list".into()));
        };
        for project in projects {
            let roots = project["roots"]
                .as_array()
                .ok_or_else(|| Failure::Protocol("Codex project roots".into()))?;
            if !roots.iter().any(|r| {
                r["path"]
                    .as_str()
                    .is_some_and(|path| key(Path::new(path)) == wanted)
            }) {
                continue;
            }
            let id = project["id"]
                .as_str()
                .filter(|id| !id.is_empty())
                .ok_or_else(|| Failure::Protocol("Codex project identity".into()))?;
            if found.as_deref().is_some_and(|old| old != id) {
                return Err(Failure::Rejected(
                    "Multiple Codex projects use this folder.".into(),
                ));
            }
            found = Some(id.to_owned());
        }
        match page.get("nextCursor") {
            Some(Value::Null) => return Ok(found),
            Some(Value::String(s)) if !s.is_empty() => cursor = json!(s),
            _ => return Err(Failure::Protocol("Codex project page".into())),
        }
    }
    Err(Failure::Protocol("Too many Codex project pages".into()))
}

fn matches_folder(returned: &Value, folder: &Path) -> bool {
    returned
        .as_str()
        .is_some_and(|path| key(Path::new(path)) == key(folder))
}

pub(super) fn start_project_thread(
    server: &mut StdioServer,
    folder: &Path,
    params: Value,
) -> Result<Value> {
    start_bound(folder, params, |method, params, write| {
        if write {
            server.mutation(method, params)
        } else {
            server.request(method, params)
        }
    })
}

fn start_bound(
    folder: &Path,
    mut params: Value,
    mut rpc: impl FnMut(&str, Value, bool) -> Result<Value>,
) -> Result<Value> {
    let project = find_project(folder, |params| rpc("project/list", params, false))?;
    if let Some(id) = &project {
        params["projectId"] = json!(id);
    }
    let started = rpc("thread/start", params, true)?;
    let thread = &started["thread"];
    if !matches_folder(&thread["cwd"], folder) || project.as_deref() != thread["projectId"].as_str()
    {
        // A thread may have been created. Never queue the user's words
        // elsewhere and never create another one automatically.
        return Err(Failure::AcceptanceUncertain);
    }
    Ok(started)
}

impl SessionStarts {
    pub fn same_codex_root(&self, left: &str, right: &str) -> bool {
        let (Some(a), Some(b)) = (self.project_folder(left), self.project_folder(right)) else {
            return false;
        };
        key(&a) == key(&b)
    }

    pub fn hud_create_codex_project(&self, folder: &str, name: &str) -> Result<Value> {
        let path = Path::new(folder);
        if name.trim().is_empty()
            || name.chars().count() > 200
            || name.chars().any(char::is_control)
            || !path.is_absolute()
            || folder.starts_with(r"\\")
            || folder.starts_with("//")
            || !self.hud_project_available(Provider::Codex, folder)
        {
            return Err(Failure::InvalidInput(
                "Project name or local directory".into(),
            ));
        }
        let executable = self
            .config
            .codex_executable
            .as_ref()
            .ok_or_else(|| Failure::Unavailable("Codex executable".into()))?;
        let mut server = StdioServer::open(
            executable,
            &self.config.codex_data,
            &environment(&self.config),
            Duration::from_secs(10),
        )?;
        let result = create_project(path, name, |method, params, write| {
            if write {
                server.mutation(method, params)
            } else {
                server.request(method, params)
            }
        });
        server.finish();
        result
    }
}

fn create_project(
    path: &Path,
    name: &str,
    mut rpc: impl FnMut(&str, Value, bool) -> Result<Value>,
) -> Result<Value> {
    if find_project(path, |params| rpc("project/list", params, false))?.is_some() {
        return Err(Failure::IdentityConflict);
    }
    let dedup = format!("agent-hud-{}", digest(key(path).as_bytes()));
    let response = rpc(
        "project/create",
        json!({"name":name,"roots":[{"path":path}],"idempotencyKey":dedup}),
        true,
    )?;
    let project = &response["project"];
    let id = project["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or(Failure::AcceptanceUncertain)?;
    let root = &project["roots"][0]["path"];
    if project["name"] != name || !matches_folder(root, path) {
        return Err(Failure::AcceptanceUncertain);
    }
    let confirmed = find_project(path, |params| rpc("project/list", params, false))
        .map_err(|_| Failure::AcceptanceUncertain)?;
    if confirmed.as_deref() != Some(id) {
        return Err(Failure::AcceptanceUncertain);
    }
    Ok(json!({"root":root,"label":name}))
}

#[cfg(test)]
mod tests;
