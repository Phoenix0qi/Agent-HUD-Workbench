//! The session list: a page of the sessions a scope, its filters and a search
//! select, with the day totals and projects they fall under.
use crate::*;
mod activity;
mod catalog;
mod row;
mod tree;
use row::{title_hints, Row};
use tree::session_project;

impl AgentHudCore {
    pub(crate) fn sessions(&mut self, params: Value) -> Result<Value, String> {
        let scope = params["scope"].as_str().unwrap_or("recent");
        let window_days = match scope {
            "active" => Some(1),
            "recent" => Some(7),
            "month" => Some(30),
            "all" => None,
            _ => return Err("scope must be active, recent, month or all".into()),
        };
        let mut page = super::pagination::SessionPage::from_query(&params)?;
        let pins = super::pagination::pinned_sessions(&params)?;
        let pinned_projects = super::pagination::pinned_projects(&params)?;
        let include_hints = params
            .get("includeTitleHints")
            .map(|v| v.as_bool().ok_or("includeTitleHints must be a boolean"))
            .transpose()?
            .unwrap_or(params.get("projectPreviewLimit").is_some());
        let roots = params
            .get("rootsOnly")
            .map(|v| v.as_bool().ok_or("rootsOnly must be a boolean"))
            .transpose()?
            .unwrap_or(true);
        // The Sessions page's rows also show their turns and context
        // (agent-hud-native-open `SessionCard`); other lists leave them out.
        let turn_bars = params
            .get("turnBars")
            .map(|v| v.as_bool().ok_or("turnBars must be a boolean"))
            .transpose()?
            .unwrap_or(false);
        let parent = params
            .get("parentId")
            .map(|v| v.as_str().ok_or("parentId must be a string"))
            .transpose()?;
        let mut activity = activity::SessionActivity::new(&params, self.logs.len())?;
        let search = params
            .get("search")
            .map(|v| v.as_str().ok_or("search must be a string"))
            .transpose()?
            .unwrap_or("");
        let search = row::search_key(search);
        let zone = params
            .get("timeZone")
            .map(|v| {
                v.as_str()
                    .and_then(|name| name.parse::<chrono_tz::Tz>().ok())
                    .ok_or("timeZone must be an IANA time-zone name")
            })
            .transpose()?
            .unwrap_or(chrono_tz::Tz::UTC);
        let now = Utc::now().timestamp_millis();
        let cutoff = window_days.map(|days| now - days * 86_400_000);
        let only = catalog::option(&params, "projectCatalogOnly")?;
        let include = catalog::option(&params, "includeProjectCatalog")? || only;
        if only {
            self.refresh_client_projects(now);
        } else {
            self.refresh_sessions_revision(now);
        }
        let filters = catalog::Filters::parse(&params, &self.session_projects)?;
        let catalog = include.then(|| {
            if parent.is_some() || params.get("state").is_some() {
                return json!([]);
            }
            filters.catalog(
                self,
                &search,
                only && params["includeSessionProjects"] == true,
            )
        });
        if only {
            return Ok(json!({"kind":"sessions","items":[],"total":0,"projectCatalog":catalog}));
        }
        let presentation = self.presentation(now);
        let logs = self.listed_sessions();
        let tree = tree::Index::new(&logs);
        let children = Self::active_subagents(&logs, now);
        let scoped = logs
            .into_iter()
            // Internal Project executors remain available by id and for usage,
            // but their original conversation is the root list entry.
            .filter(|log| !roots || parent.is_some() || !self.is_claude_project_worker(log))
            .filter(|log| {
                let related = tree.includes(log, roots, parent);
                // Only a confirmed desktop turn can outlive a time window.
                // Old unfinished rollout lines alone still expire as before.
                related
                    && cutoff.is_none_or(|cutoff| {
                        self.session_projects
                            .desktop_state(log)
                            .is_some_and(|(state, _)| state == "running")
                            || presentation
                                .activity_at(
                                    log,
                                    children
                                        .get(&(log.source.as_str(), log.id.as_str()))
                                        .copied(),
                                )
                                .is_some_and(|at| at >= cutoff)
                    })
            })
            .collect::<Vec<_>>();
        let mut extras = if parent.is_none() && self.hook_events.revision() != 0 {
            let existing = self.known_sessions();
            self.hook_events
                .extra_sessions(now, window_days.unwrap_or(30), &existing)
                .into_iter()
                .map(|row| self.protect_claude_project_extra(row))
                .filter(|row| self.agent_on(row["source"].as_str().unwrap_or("")))
                .collect::<Vec<_>>()
        } else {
            vec![]
        };
        if parent.is_none() && self.client_on(agent_hud_agents::split::CLAUDE_DESKTOP) {
            extras.extend(self.claude_project_rows().into_iter().filter(|row| {
                cutoff.is_none_or(|cutoff| {
                    row["lastMessageAt"]
                        .as_str()
                        .and_then(metering::date_ms)
                        .is_some_and(|at| at >= cutoff)
                })
            }));
        }
        let mut sources = scoped.iter().map(|l| l.source.clone()).collect::<Vec<_>>();
        sources.extend(
            extras
                .iter()
                .filter_map(|row| row["source"].as_str().map(str::to_owned)),
        );
        sources.sort();
        sources.dedup();
        let clients = &self.session_projects;
        let mut project_labels = BTreeMap::new();
        let rows = scoped
            .into_iter()
            .map(|log| {
                let project = clients.id(log);
                if let (Some(id), Some(label)) = (&project, clients.label(log)) {
                    project_labels.insert(id.clone(), label.to_owned());
                }
                (Row::Log(log), project)
            })
            .chain(extras.into_iter().filter_map(|mut row| {
                if clients.archived_row(&row) {
                    return None;
                }
                row["project"] = json!(session_project(
                    &row["navigationTarget"],
                    row["cwd"].as_str()
                ));
                clients.apply(&mut row);
                let project = row["project"].as_str().map(str::to_owned);
                Some((Row::Extra(row), project))
            }))
            .collect::<Vec<_>>();
        let mut projects = rows
            .iter()
            .map(|(_, project)| project.clone())
            .collect::<Vec<_>>();
        projects.sort_by(crate::projects::compare);
        projects.dedup();
        for (row, project) in &rows {
            if let (Row::Extra(v), Some(id)) = (row, project) {
                if let Some(label) = v["desktopProject"]["projectLabel"]
                    .as_str()
                    .or(v["projectLabel"].as_str())
                    .filter(|name| !name.trim().is_empty())
                {
                    project_labels.insert(id.clone(), label.trim().to_owned());
                }
            }
        }
        let rows = rows
            .into_iter()
            .filter(|(row, project)| filters.matches(row.identity().0, project.as_deref()))
            .collect::<Vec<_>>();
        let state = |row: &Row<'_>| -> &'static str {
            match row {
                Row::Log(log) => presentation.session_state(
                    log,
                    children
                        .get(&(log.source.as_str(), log.id.as_str()))
                        .copied(),
                ),
                Row::Extra(_)
                    if presentation.awaiting_input(row.identity().0, row.identity().1) =>
                {
                    "waiting"
                }
                Row::Extra(value) => match value["state"].as_str() {
                    Some("waiting") => "waiting",
                    Some("running") => "running",
                    Some("idle") => "idle",
                    _ => "unverified",
                },
            }
        };
        // Order the complete persisted heads before paging. Rendering a small
        // HUD page must not silently cap its scope at the first 200 rows.
        let projection = self.usage_projection.as_ref();
        let hints = if include_hints {
            title_hints(&rows, projection)
        } else {
            vec![None; rows.len()]
        };
        let mut rows = rows
            .into_iter()
            .zip(hints)
            .filter_map(|((row, project), hint)| {
                let project = project.unwrap_or_else(|| projects::UNASSIGNED.into());
                if !search.is_empty()
                    && !row.matches_search(
                        &search,
                        row.title(projection),
                        &project,
                        project_labels.get(&project),
                        hint.as_deref(),
                    )
                {
                    return None;
                }
                let state = state(&row);
                activity
                    .matches(&row, &project, state)
                    .then_some((row, state, project, hint))
            })
            .collect::<Vec<_>>();
        rows.sort_unstable_by(|(a, ..), (b, ..)| {
            b.message_at()
                .cmp(&a.message_at())
                .then_with(|| a.identity().cmp(&b.identity()))
        });
        let total = rows.len();
        let claude_shares = self.claude_window_shares(now);
        let selected = self.selected();
        let family = session_breakdown::Family::new(&selected);
        let currency = self.deepseek_account_currency();
        // What every matching session spent, not only this page's, by the
        // local day of its last message (a later one under today): the
        // Sessions page's day headers and Today card. The six days before
        // today are named, older ones are Earlier. The rows are in order, so
        // each day covers the next of them. A day's money reads as a row's:
        // the whole cost while every session has one, else each session's
        // whole or priced cost, with the unpriced tokens of those with none.
        #[derive(Default)]
        struct Day {
            date: Option<chrono::NaiveDate>,
            sessions: usize,
            tokens: u64,
            usage: Option<Usage>,
            /// The sum of whole costs while every session has one.
            whole: Option<f64>,
            priced: Option<f64>,
            unpriced: u64,
            /// The most tokens first, each with its row's position.
            top: Vec<(u64, usize)>,
            rest: (usize, u64),
        }
        let today = statistics::local_date(zone, now);
        let named = today - chrono::Days::new(6);
        let mut days = Vec::<Day>::new();
        let mut project_counts = BTreeMap::<String, usize>::new();
        let mut project_sources = BTreeMap::<&str, BTreeMap<&str, usize>>::new();
        let item_indices = page.indices(
            rows.iter().map(|(row, _, project, _)| {
                let (source, id, _) = row.identity();
                (project.as_str(), source, id)
            }),
            &pins,
            &pinned_projects,
        );
        for (index, (row, _, project, _)) in rows.iter().enumerate() {
            *project_counts.entry(project.clone()).or_default() += 1;
            // Source badges describe every match in the project, including
            // agents whose most recent chat is beyond the visible preview.
            if include_hints {
                *project_sources
                    .entry(project)
                    .or_default()
                    .entry(row.identity().0)
                    .or_default() += 1;
            }
            let date = row
                .message_at()
                .map(|at| statistics::local_date(zone, at.min(now)))
                .filter(|date| *date >= named);
            if days.last().is_none_or(|day| day.date != date) {
                days.push(Day {
                    date,
                    whole: Some(0.0),
                    ..Day::default()
                });
            }
            let day = days.last_mut().unwrap();
            let (tokens, usage, cost, (priced, unpriced)) = match row {
                Row::Log(log) => {
                    let (usage, _) = family.usage(log);
                    let cost = family.list_cost(log);
                    (usage.total(), Some(usage), cost, family.priced_cost(log))
                }
                Row::Extra(value) => {
                    let kind = |key| value["usage"][key].as_u64().unwrap_or(0);
                    (
                        value["tokens"].as_u64().unwrap_or(0),
                        value["usage"].is_object().then(|| Usage {
                            input: kind("input"),
                            output: kind("output"),
                            read: kind("cacheRead"),
                            write: kind("cacheWrite"),
                            reasoning: kind("reasoning"),
                        }),
                        value["cost"].as_f64(),
                        (
                            value["pricedCost"].as_f64(),
                            value["unpricedTokens"].as_u64().unwrap_or(0),
                        ),
                    )
                }
            };
            day.sessions += 1;
            day.tokens += tokens;
            if let Some(usage) = usage {
                day.usage.get_or_insert_default().add(usage);
            }
            day.whole = day.whole.zip(cost).map(|(sum, cost)| sum + cost);
            if let Some(part) = cost.or(priced) {
                *day.priced.get_or_insert(0.0) += part;
            }
            if cost.is_none() {
                day.unpriced += unpriced;
            }
            if tokens > 0 {
                let at = day.top.iter().position(|(most, _)| *most < tokens);
                day.top.insert(at.unwrap_or(day.top.len()), (tokens, index));
                if day.top.len() > 5 {
                    let (tokens, _) = day.top.pop().unwrap();
                    day.rest = (day.rest.0 + 1, day.rest.1 + tokens);
                }
            }
        }
        let days = days
            .into_iter()
            .map(|day| {
                let top = day
                    .top
                    .iter()
                    .map(|(tokens, index)| {
                        let row = &rows[*index].0;
                        let id = row.identity().1;
                        let title = row.title(projection);
                        json!({"id": id, "title": title, "tokens": tokens})
                    })
                    .collect::<Vec<_>>();
                let start = day.date.map(|date| statistics::day_start(zone, date));
                Ok(json!({
                    "start": start.transpose()?.map(iso),
                    "sessions": day.sessions,
                    "tokens": day.tokens,
                    "usage": day.usage.map(Usage::json),
                    "cost": day.whole,
                    "pricedCost": day.priced,
                    "unpricedTokens": day.unpriced,
                    "top": top,
                    "rest": {"count": day.rest.0, "tokens": day.rest.1},
                }))
            })
            .collect::<Result<Vec<_>, String>>()?;
        if turn_bars {
            // Forgets the sessions no longer listed, so the map follows the logs.
            let listed = selected
                .iter()
                .map(|log| log.path.as_path())
                .collect::<HashSet<_>>();
            self.session_rows
                .borrow_mut()
                .retain(|path, _| listed.contains(path.as_path()));
        }
        let mut desktop_rows = Vec::new();
        let mut items = item_indices
            .into_iter()
            .enumerate()
            .map(|(position, index)| {
                let (row, state, _, hint) = &rows[index];
                let mut value = match row {
                    Row::Extra(row) => {
                        let mut value = row.clone();
                        value["state"] = json!(state);
                        value
                    }
                    Row::Log(log) => {
                        if clients.is_local_desktop(log) {
                            desktop_rows.push(position);
                        }
                        let mut value = presentation.session(
                            log,
                            children
                                .get(&(log.source.as_str(), log.id.as_str()))
                                .copied(),
                        );
                        value["state"] = json!(state);
                        Self::session_totals(&mut value, log, &family, currency.as_deref());
                        if turn_bars {
                            if let Value::Object(fields) = self.session_row_usage(log, &family) {
                                for (key, field) in fields {
                                    value[key] = field;
                                }
                            }
                        }
                        if let Some(title) = self
                            .usage_projection
                            .as_ref()
                            .and_then(|p| p.titles.get(&log.id))
                        {
                            value["title"] = json!(title);
                        }
                        if let Some(pct) = claude_shares.get(&log.path) {
                            value["pctOfWindow"] = json!(*pct);
                        }
                        value
                    }
                };
                tree.annotate(&mut value);
                if let Some(hint) = hint {
                    value["titleHint"] = json!(hint);
                }
                value
            })
            .collect::<Vec<_>>();
        clients.attach_desktop_receipts(&mut items, &desktop_rows);
        let next = page.next_offset();
        let mut value = json!({"kind":"sessions","revision":self.sessions_revision,"generatedAt":Utc::now().to_rfc3339(),"items":items,"total":total,"stateCounts":activity.counts(),"projectActivity":activity.projects,"nextOffset":next,"sources":sources,"projects":projects,"projectLabels":project_labels,"projectCounts":project_counts,"projectSources":project_sources,"days":days});
        if let Some(entries) = catalog {
            value["projectCatalog"] = entries;
        }
        Ok(value)
    }
}
