use super::*;

// Read markers belong to the HUD, keyed by client and native session id.
// Count the full matching index, including sessions outside a project's
// preview. An unread reply is independent of the current running state.
pub(super) struct SessionActivity<'a> {
    filter: Option<&'a str>,
    unread: Option<HashSet<(&'a str, &'a str)>>,
    all: usize,
    waiting: usize,
    running: usize,
    unread_count: usize,
    pub(super) projects: BTreeMap<String, Counts>,
}

#[derive(Default, serde::Serialize)]
pub(super) struct Counts {
    running: usize,
    unread: usize,
}

impl<'a> SessionActivity<'a> {
    pub(super) fn new(params: &'a Value, indexed: usize) -> Result<Self, String> {
        let filter = params
            .get("state")
            .map(|v| match v.as_str() {
                Some(s @ ("waiting" | "running" | "unread")) => Ok(s),
                _ => Err("state must be waiting, running or unread"),
            })
            .transpose()?;
        let unread = params
            .get("unreadSessions")
            .map(|v| {
                let rows = v.as_array().ok_or("unreadSessions must be an array")?;
                // Desktop dots are independent of the bounded HUD history.
                if rows.len() > 512 + indexed {
                    return Err("too many unreadSessions");
                }
                rows.iter()
                    .map(|row| {
                        let field = |name: &str| {
                            row[name]
                                .as_str()
                                .filter(|v| !v.trim().is_empty())
                                .ok_or("unreadSessions needs source and id")
                        };
                        Ok((field("source")?, field("id")?))
                    })
                    .collect::<Result<HashSet<_>, &str>>()
            })
            .transpose()?;
        Ok(Self {
            filter,
            unread,
            all: 0,
            waiting: 0,
            running: 0,
            unread_count: 0,
            projects: BTreeMap::new(),
        })
    }

    pub(super) fn matches(&mut self, row: &Row<'_>, project: &str, state: &str) -> bool {
        let (source, id, _) = row.identity();
        let unread = self
            .unread
            .as_ref()
            .is_some_and(|set| set.contains(&(source, id)));
        self.all += 1;
        self.running += usize::from(state == "running");
        self.waiting += usize::from(state == "waiting");
        self.unread_count += usize::from(unread);
        let keep = match self.filter {
            Some("unread") => unread,
            Some(s) => s == state,
            None => true,
        };
        if keep && self.unread.is_some() && (unread || state == "running") {
            let counts = self.projects.entry(project.to_owned()).or_default();
            counts.running += usize::from(state == "running");
            counts.unread += usize::from(unread);
        }
        keep
    }

    pub(super) fn counts(&self) -> Value {
        let mut counts = json!({"all":self.all,"running":self.running,"waiting":self.waiting});
        if self.unread.is_some() {
            counts["unread"] = json!(self.unread_count);
        }
        counts
    }
}
