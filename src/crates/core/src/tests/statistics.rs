//! Statistics drawn from the ledger, asked the way the Usage page asks.
use super::*;

#[test]
fn rewriting_a_log_with_a_shorter_history_drops_the_earlier_usage_immediately() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join(".claude/projects/p");
    fs::create_dir_all(&root).unwrap();
    let id = "11111111-2222-3333-4444-555555555555";
    let path = root.join(format!("{id}.jsonl"));
    let now = Utc::now().timestamp_millis();
    let day = 86_400_000;
    let call = |key: &str, at| {
        json!({"type":"assistant", "sessionId":id, "timestamp":crate::iso(at),
            "message":{"id":key,"model":"claude-opus-4-5","role":"assistant",
            "content":[{"type":"text","text":"Done."}],
            "usage":{"input_tokens":100,"output_tokens":25}}})
    };
    let tail = format!("{}\n", call("b", now - day));
    fs::write(&path, format!("{}\n{tail}", call("a", now - 8 * day))).unwrap();
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    let query = json!({"from":crate::iso(now - 30 * day),"to":crate::iso(now),
        "bucketMinutes":1440,"timeZone":"UTC"});
    let tokens = |core: &mut AgentHudCore| {
        core.request("statistics", query.clone()).unwrap()["totals"]["selectedTokens"].clone()
    };
    assert_eq!(tokens(&mut core), 250);
    fs::write(&path, tail).unwrap();
    core.request("refresh", json!({})).unwrap();
    assert_eq!(tokens(&mut core), 125);
    core.statistics.cache = Default::default();
    assert_eq!(tokens(&mut core), 125);
}

#[test]
fn every_query_at_a_revision_answers_as_it_would_alone() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join(".claude/projects/p");
    fs::create_dir_all(&root).unwrap();
    let now = Utc::now().timestamp_millis();
    let (hour, day) = (3_600_000i64, 86_400_000i64);
    let iso = |at: i64| {
        DateTime::<Utc>::from_timestamp_millis(at)
            .unwrap()
            .to_rfc3339()
    };
    // Sessions of different ages, the oldest beyond a year.
    let ages = [hour, 2 * day, 20 * day, 45 * day, 200 * day, 380 * day];
    for (index, age) in ages.iter().enumerate() {
        let id = format!("3111111{index}-2222-3333-4444-555555555555");
        let model = ["claude-opus-4-5", "claude-sonnet-4-5"][index % 2];
        let prompt = json!({"type":"user","sessionId":id,"uuid":"p","timestamp":iso(now - age - 1_000),
            "message":{"role":"user","content":"Go on."}});
        // The second call sends the whole prompt again: the cache lapsed.
        let call = |message: &str, at: i64| {
            json!({"type":"assistant","sessionId":id,"timestamp":iso(at),
                "message":{"id":message,"model":model,"role":"assistant","content":[{"type":"text","text":"Done."}],
                "usage":{"input_tokens":1_000,"output_tokens":500,"cache_creation_input_tokens":20_000,"cache_read_input_tokens":0}}})
        };
        fs::write(
            root.join(format!("{id}.jsonl")),
            format!(
                "{prompt}\n{}\n{}\n",
                call("m1", now - age),
                call("m2", now - age + 60_000)
            ),
        )
        .unwrap();
    }
    let mut core = fixture(temp.path());
    core.request("snapshot", json!({})).unwrap();
    // A cold historical cwd must not trigger repository discovery to draw a
    // chart. A local repository marker makes discovery observable without a network mount.
    let repo = temp.path().join("history-repository");
    let cwd = repo.join("src");
    fs::create_dir_all(repo.join(".git")).unwrap();
    fs::create_dir_all(&cwd).unwrap();
    let cwd = cwd.to_str().unwrap();
    let historical_id = "31111114-2222-3333-4444-555555555555";
    core.logs
        .values_mut()
        .find(|log| log.id == historical_id)
        .unwrap()
        .cwd = Some(cwd.to_owned());
    let range = |from: i64, to: i64, bucket: i64, extra: Value| {
        let mut query = json!({"from":iso(from),"to":iso(to),"bucketMinutes":bucket,
            "tokenKinds":["input","output","cacheWrite"],"costKinds":"all","timeZone":"UTC"});
        query
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        query
    };
    let queries = [
        range(now - 30 * day, now, 1440, json!({})),
        range(now - 370 * day, now, 1440, json!({})),
        range(now - 30 * day, now, 1440, json!({"providers":["claude"]})),
        range(
            now - 30 * day,
            now,
            1440,
            json!({"models":["claude-model:claude-opus-4-5"]}),
        ),
        range(now - 90 * day, now, 1440, json!({})),
        range(now - 7 * day, now, 60, json!({})),
        range(
            now - 200 * day - 12 * hour,
            now - 199 * day - 12 * hour,
            60,
            json!({}),
        ),
        range(now - 365 * day, now, 1440, json!({})),
    ];
    let ask = |core: &mut AgentHudCore, query: &Value| {
        let mut value = core.request("statistics", query.clone()).unwrap();
        value.as_object_mut().unwrap().remove("generatedAt");
        value
    };
    let first = queries
        .iter()
        .map(|query| ask(&mut core, query))
        .collect::<Vec<_>>();
    // Asked again, the answers come from the cache.
    let again = queries
        .iter()
        .map(|query| ask(&mut core, query))
        .collect::<Vec<_>>();
    let revision = &first[0]["dataRevision"];
    for (index, query) in queries.iter().enumerate() {
        assert_eq!(&first[index]["dataRevision"], revision, "one revision");
        core.statistics.cache = Default::default();
        let alone = ask(&mut core, query);
        assert_eq!(first[index], alone, "{query}");
        assert_eq!(again[index], alone, "{query}");
    }
    assert!(
        first[0]["totals"]["selectedTokens"].as_u64().unwrap() > 0
            && first[1]["providers"][0]["recachedCost"].is_number(),
        "{}",
        first[1]
    );
    assert!(first[0]["previous"].is_object(), "the month before");
    assert!(first[4]["previous"].is_object(), "the quarter before");
    assert!(first[1]["previous"].is_null(), "no year before");
    let ranked = |stats: &Value| {
        stats["providers"][0]["topSessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["session"]["id"] == historical_id)
            .unwrap()["session"]
            .clone()
    };
    assert_eq!(ranked(&first[1])["cwd"], cwd);
    assert!(ranked(&first[1])["project"].is_null());
    assert!(crate::projects::known_project_id(Some(cwd)).is_none());
    let project = crate::projects::project_id(Some(cwd)).unwrap();
    core.statistics.cache = Default::default();
    assert_eq!(ranked(&ask(&mut core, &queries[1]))["project"], project);
    assert!(
        first[6]["totals"]["selectedTokens"].as_u64().unwrap() > 0,
        "the day picked"
    );
}
