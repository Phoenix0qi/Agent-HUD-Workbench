use super::{HashMap, HashSet, Index, Path, Value};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use std::io::Read;

/// Read the small catalog only. A source's logs, including compressed
/// history, are already indexed by ingestion and never opened here.
fn read<T: for<'a> Deserialize<'a> + Default>(file: &Path) -> Option<T> {
    let source = match std::fs::File::open(file) {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Some(T::default()),
        Err(_) => return None,
    };
    let mut data = Vec::new();
    source.take(16 * 1024 * 1024).read_to_end(&mut data).ok()?;
    serde_json::from_slice(&data).ok()
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "kebab-case")]
struct Codex {
    local_projects: HashMap<String, Value>,
    thread_project_assignments: HashMap<String, Value>,
    thread_project_membership_host_ids: HashMap<String, String>,
    projectless_thread_ids: HashSet<String>,
    #[serde(skip)]
    projectless_folders: HashMap<String, HashSet<String>>,
}

// Newer desktops leave the pre-migration JSON in place, even after a chat
// is moved. Never merge its assignments back into a live SQLite catalog.
// Read only project settings in one committed snapshot.
fn desktop(home: &Path) -> Option<Codex> {
    let db = home.join(".codex-global-state.sqlite");
    let legacy = || read(&home.join(".codex-global-state.json"));
    if !db.try_exists().ok()? {
        return legacy();
    }
    let conn = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    conn.busy_timeout(std::time::Duration::ZERO).ok()?;
    let mut query = conn
        .prepare(
            "SELECT key, value FROM settings WHERE scope='global' AND (key IN
         ('local-projects','thread-project-assignments',
          'thread-project-membership-host-ids','projectless-thread-ids')
          OR key GLOB 'electron-owner-value:thread-projectless-output-directories:*')",
        )
        .ok()?;
    let mut rows = query.query([]).ok()?;
    let mut values = serde_json::Map::new();
    let mut folders = HashMap::<String, HashSet<String>>::new();
    let mut remaining = 16 * 1024 * 1024usize;
    while let Some(row) = rows.next().ok()? {
        let bytes = row.get_ref(1).ok()?.as_bytes().ok()?;
        remaining = remaining.checked_sub(bytes.len())?;
        let name: String = row.get(0).ok()?;
        if name.starts_with("electron-owner-value:") {
            // This metadata belongs to one owner and may outlive a move.
            // Keep a hint keyed by thread AND its original folder, never
            // guess projectlessness from a date or folder name alone.
            if let Ok(Value::Object(outputs)) = serde_json::from_slice(bytes) {
                for (id, path) in outputs {
                    let Some(path) = path.as_str() else { continue };
                    if let Some(cwd) = super::key(path).strip_suffix("/outputs") {
                        folders.entry(id).or_default().insert(cwd.to_owned());
                    }
                }
            }
        } else {
            values.insert(name, serde_json::from_slice(bytes).ok()?);
        }
    }
    if values.is_empty() {
        return legacy();
    }
    let mut state: Codex = serde_json::from_value(Value::Object(values)).ok()?;
    folders.retain(|id, _| {
        !state.projectless_thread_ids.contains(id)
            && !state.thread_project_assignments.contains_key(id)
            && state
                .thread_project_membership_host_ids
                .get(id)
                .is_none_or(|host| host == "local")
    });
    state.projectless_folders = folders;
    Some(state)
}

fn modified(project: &Value) -> i64 {
    project["updatedAt"]
        .as_i64()
        .or_else(|| project["createdAt"].as_i64())
        .unwrap_or_default()
}

pub(super) fn codex(home: &Path) -> Option<Index> {
    let mut state = desktop(home)?;
    let mut index = Index {
        projectless: std::mem::take(&mut state.projectless_thread_ids),
        projectless_folders: std::mem::take(&mut state.projectless_folders),
        ..Index::default()
    };
    let mut ids = HashMap::new();
    for (id, project) in &state.local_projects {
        let paths = project["rootPaths"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        if let Some(project) = index.add(
            project["name"].as_str().unwrap_or_default(),
            paths,
            modified(project),
        ) {
            ids.insert(id.as_str(), project);
        }
    }
    for (thread, membership) in &state.thread_project_assignments {
        if membership["projectKind"] != "local"
            || state
                .thread_project_membership_host_ids
                .get(thread)
                .is_some_and(|host| host != "local")
        {
            continue;
        }
        if let Some(p) = membership["projectId"].as_str().and_then(|id| ids.get(id)) {
            index.by_session.insert(thread.clone(), p.clone());
        }
    }
    let db = home.join("state_5.sqlite");
    if db.is_file() {
        // Imported app-server projects can use different ids than local
        // projects. Read both catalogs and prefer a concrete SQL membership.
        if let Err(err) = server_projects(&db, &mut index, &state) {
            if matches!(
                err.sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
            ) {
                return None;
            }
            // Older agents have no projects table. The desktop state still works.
        }
        if let Err(err) = super::desktop::refresh(home, &mut index) {
            if matches!(
                err.sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
            ) {
                return None;
            }
            // A missing/older schema keeps the log-based state machine.
        }
    }
    Some(index)
}

fn server_projects(file: &Path, index: &mut Index, desktop: &Codex) -> rusqlite::Result<()> {
    let db = Connection::open_with_flags(
        file,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(std::time::Duration::ZERO)?;
    let mut projects = HashMap::<String, (String, Vec<String>, i64)>::new();
    // Older app-server stores have no timestamp. Keep their roots visible.
    let select = |column: &str| {
        db.prepare(&format!(
            "SELECT p.id,p.name,r.path,{column} FROM projects p
         JOIN project_roots r ON p.id=r.project_id ORDER BY r.position"
        ))
    };
    let mut query = select("p.updated_at_ms").or_else(|_| select("0"))?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let label: Option<String> = row.get(1)?;
        let updated = row.get::<_, Option<i64>>(3)?.unwrap_or_default();
        projects
            .entry(id)
            .or_insert_with(|| (label.unwrap_or_default(), Vec::new(), updated))
            .1
            .push(row.get(2)?);
    }
    let mut ids = HashMap::new();
    for (id, (label, paths, updated)) in projects {
        if let Some(p) = index.add(&label, paths.iter().map(String::as_str).collect(), updated) {
            ids.insert(id, p);
        }
    }
    // This query is covered by the project index, not the table containing
    // prompts. Do not scan all threads on each client write.
    let mut query = db.prepare("SELECT id,project_id FROM threads WHERE project_id IS NOT NULL")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let project: String = row.get(1)?;
        if let Some(p) = ids.get(&project) {
            index.by_session.insert(id, p.clone());
        }
    }
    // A moved thread can retain its original cwd in the rollout forever.
    // Read just the current folder and id from the covering desktop index.
    // Older databases lacking this index retain the catalog/rollout fallback.
    if index.by_folder.is_empty() {
        return Ok(());
    }
    let mut query = db.prepare(
        "SELECT id,cwd FROM threads INDEXED BY idx_threads_archived_cwd_recency_at_ms
         WHERE archived=0 AND cwd IS NOT NULL ORDER BY cwd",
    )?;
    let mut rows = query.query([])?;
    let mut previous = String::new();
    let mut current = None;
    while let Some(row) = rows.next()? {
        let cwd = row.get_ref(1)?.as_str()?;
        if cwd != previous {
            cwd.clone_into(&mut previous);
            current = index.folder(cwd).cloned();
        }
        let Some(project) = current.as_ref() else {
            continue;
        };
        let id = row.get_ref(0)?.as_str()?;
        if !index.projectless.contains(id)
            && !index.by_session.contains_key(id)
            && !desktop.thread_project_assignments.contains_key(id)
            && desktop
                .thread_project_membership_host_ids
                .get(id)
                .is_none_or(|host| host == "local")
        {
            index.by_session.insert(id.to_owned(), project.clone());
        }
    }
    Ok(())
}

pub(super) fn deepseek(home: &Path) -> Option<Index> {
    let file: Value = read(&home.join("storages/workspace.json"))?;
    let mut index = Index::default();
    let global = &file["global"];
    let table = &file["tables"]["workspaces"];
    for id in global["workspaceIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        let item = &table[id];
        let Some(path) = item["path"].as_str() else {
            continue;
        };
        // Harness creates this built-in scratch directory for projectless
        // sessions. A real user project with the same leaf is unaffected.
        if super::key(path).ends_with("/deepseek-harness/default-workspace")
            && item["title"] == "default-workspace"
        {
            index.projectless.extend(
                item["sessionIds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(|id| format!("deepseek:{id}")),
            );
            continue;
        }
        let Some(project) = index.add(
            item["title"].as_str().unwrap_or_default(),
            vec![path],
            modified(item),
        ) else {
            continue;
        };
        for session in item["sessionIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            index
                .by_session
                .entry(format!("deepseek:{session}"))
                .or_insert_with(|| project.clone());
        }
    }
    for session in global["archivedSessionIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        index.archived.insert(format!("deepseek:{session}"));
    }
    Some(index)
}
