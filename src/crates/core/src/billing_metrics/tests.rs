use super::*;
use rusqlite::params;

const NOW: i64 = 1_791_000_000_000; // on a 15-minute boundary
const MODEL: &str = "deepseek-v4-pro#deepseek-official";
const PATH: &str = "example";

fn db() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    crate::database::schema(&db).unwrap();
    db
}

fn call(db: &Connection, key: i64, path: &str, source: &str, model: &str, at: i64) {
    db.execute(
        "INSERT INTO usage_meter_event
         (contribution,event_key,source,model,at_ms,input,output,cache_read,cache_write,reasoning,duration_ms)
         VALUES(?1,?2,?3,?4,?5,1000,90,10,100,10,2000)",
        params![path, key, source, model, at],
    ).unwrap();
}

fn metrics(cache: &Cache, now: i64, currency: &str, pending: &HashMap<&str, Option<i64>>) -> Value {
    cache.metrics(
        &json!({"vendor":"deepseek","consumerRoutes":["deepseek-official"],
            "consumerHome":"fixture","amount":20.,"currency":currency}),
        now,
        &[(PathBuf::from("fixture").join("sessions"), "deepseek")],
        pending,
    )
}

#[test]
fn slots_match_individually_priced_calls_and_only_selected_official_routes() {
    let db = db();
    let times = [
        NOW - 30 * DAY,
        NOW - 7 * DAY,
        NOW - DAY,
        NOW - 12 * 3_600_000,
        NOW - 1,
    ];
    for (key, at) in times.into_iter().enumerate() {
        call(&db, key as i64, PATH, "deepseek", MODEL, at);
    }
    call(&db, 5, PATH, "deepseek", MODEL, NOW - 30 * DAY - 1);
    call(&db, 6, PATH, "codex", MODEL, NOW - 1);
    call(
        &db,
        7,
        PATH,
        "deepseek",
        "deepseek-v4-pro#openrouter",
        NOW - 1,
    );
    call(&db, 8, "excluded", "deepseek", MODEL, NOW - 1);
    let mut cache = Cache::default();
    cache
        .prepare(&db, 1, &[PATH.into(), PATH.into()], NOW)
        .unwrap();
    let tokens = metering::price_tokens(Usage {
        input: 1000,
        output: 90,
        read: 10,
        write: 100,
        reasoning: 10,
    });
    for region in [pricing::Region::China, pricing::Region::International] {
        let currency = region.currency();
        let data = metrics(&cache, NOW, currency, &HashMap::new());
        for (name, days, step) in [
            ("day", 1, 3_600_000),
            ("week", 7, 21_600_000),
            ("month", 30, DAY),
        ] {
            let got = &data["periods"][name];
            let mut buckets = BTreeMap::<i64, i128>::new();
            let mut count = 0;
            for at in times.into_iter().filter(|at| *at >= NOW - days * DAY) {
                let price =
                    pricing::cost_at("deepseek", MODEL, &tokens, true, region, Some(at)).unwrap();
                *buckets.entry(at.div_euclid(step) * step).or_default() += price.amount_pico;
                count += 1;
            }
            let cost = buckets.values().sum::<i128>() as f64 / 1e12;
            assert_eq!(got["consumed"]["used"], 1210 * count);
            assert_eq!(got["cost"]["amount"], cost);
            assert_eq!(got["burnRate"]["perDay"], cost / days as f64);
            assert!(got["runsOutAt"].is_string());
            let series = got["series"].as_array().unwrap();
            assert_eq!(series.len(), buckets.len());
            for (point, (at, price)) in series.iter().zip(buckets) {
                assert_eq!(
                    metering::date_ms(point["timestamp"].as_str().unwrap()),
                    Some(at)
                );
                assert_eq!(point["amount"], price as f64 / 1e12);
            }
        }
    }
    // The lower bound includes its whole slot until the next quarter hour.
    assert!(cache.current(1, NOW + SLOT));
    for (offset, used) in [(SLOT - 1, 3630), (SLOT, 2420)] {
        assert_eq!(
            metrics(&cache, NOW + offset, "CNY", &HashMap::new())["periods"]["day"]["consumed"]
                ["used"],
            used
        );
    }
}

#[test]
fn timestamps_refresh_reply_and_cost_on_their_distinct_boundaries() {
    let db = db();
    for i in 0..3 {
        call(
            &db,
            i,
            PATH,
            "deepseek",
            MODEL,
            NOW - WINDOWS[0] + 2000 + i * 5000,
        );
    }
    for i in 3..6 {
        call(&db, i, PATH, "deepseek", MODEL, NOW - 2 * DAY);
    }
    let paths = [PATH.into()];
    let mut cache = Cache::default();
    cache.prepare(&db, 1, &paths, NOW).unwrap();
    let rate = |cache: &Cache, now| {
        metrics(cache, now, "CNY", &HashMap::new())["periods"]["day"]["replyRate"].clone()
    };
    assert_eq!(rate(&cache, NOW)["calls"], 3);
    assert!(!cache.current(1, NOW + 1));
    let slot_addr = cache.slots.values().next().unwrap() as *const Slot;
    cache.prepare(&db, 1, &paths, NOW + 1).unwrap();
    assert_eq!(
        cache.slots.values().next().unwrap() as *const Slot,
        slot_addr
    );
    assert_eq!(rate(&cache, NOW + 1)["calls"], 6); // hourly sample fell back to the week
    assert_eq!(rate(&cache, NOW + 1)["tokensPerSecond"], 50.);
    call(&db, 10, PATH, "deepseek", MODEL, NOW + 100);
    for (time, used) in [
        (NOW + 2, 3630),
        (NOW + 100, 3630),
        (NOW + 101, 4840),
        (NOW, 3630),
    ] {
        cache.prepare(&db, 2, &paths, time).unwrap();
        assert_eq!(
            metrics(&cache, time, "USD", &HashMap::new())["periods"]["day"]["consumed"]["used"],
            used
        );
    }
}

#[test]
fn unknown_prices_incomplete_coverage_and_query_failures_never_claim_exact_cost() {
    let db = db();
    call(&db, 1, PATH, "deepseek", MODEL, NOW - 1000);
    call(
        &db,
        2,
        PATH,
        "deepseek",
        "missing-price#deepseek-official",
        NOW - 900,
    );
    let mut cache = Cache::default();
    let paths = [PATH.into()];
    cache.prepare(&db, 1, &paths, NOW).unwrap();
    let got = metrics(&cache, NOW, "CNY", &HashMap::new());
    assert_eq!(got["periods"]["month"]["consumed"]["used"], 2420);
    assert!(got["periods"]["month"]["cost"].is_null());
    assert!(got["periods"]["month"]["series"][0]["amount"].is_null());
    let pending = metrics(&cache, NOW, "CNY", &HashMap::from([("deepseek", None)]));
    assert_eq!(pending["periods"]["day"]["coverage"]["complete"], false);
    assert!(pending["periods"]["day"]["consumed"].is_null());
    let unlinked = cache.metrics(
        &json!({"vendor":"codex","currency":"USD"}),
        NOW,
        &[],
        &HashMap::new(),
    );
    assert!(unlinked["periods"]["day"]["series"]
        .as_array()
        .unwrap()
        .is_empty());
    db.execute("DROP TABLE usage_meter_event", []).unwrap();
    cache.prepare(&db, 1, &paths, NOW + 1).unwrap(); // cache hit must not execute SQL
    assert!(cache.prepare(&db, 2, &paths, NOW + 1).is_err());
    assert!(cache.current(1, NOW));
    assert_eq!(got, metrics(&cache, NOW, "CNY", &HashMap::new()));
}

#[test]
fn dense_ledger_storage_is_bounded_by_slots_not_call_count() {
    let db = db();
    // Spread calls across every possible quarter hour, then concentrate
    // the same sample in one slot. No truncation or per-event cache.
    let slots = 30 * DAY / SLOT + 1;
    let calls = slots * 5;
    let now = NOW + 30_000;
    db.execute(
        "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?1)
         INSERT INTO usage_meter_event(contribution,event_key,source,model,at_ms,input,output,cache_read,cache_write,reasoning)
         SELECT ?2,i,'deepseek',?3,?4-(i%?5)*?6,100,20,0,0,0 FROM n",
         params![calls,PATH,MODEL,NOW,slots,SLOT],
    ).unwrap();
    let mut cache = Cache::default();
    for (revision, expected) in [(1, slots), (2, 1)] {
        if revision == 2 {
            db.execute("UPDATE usage_meter_event SET at_ms=?1", [NOW])
                .unwrap();
        }
        cache.prepare(&db, revision, &[PATH.into()], now).unwrap();
        assert_eq!(cache.slots.len(), expected as usize);
        assert_eq!(
            metrics(&cache, now, "CNY", &HashMap::new())["periods"]["month"]["consumed"]["used"],
            calls * 120
        );
    }
    cache.prepare(&db, 3, &[], now).unwrap();
    assert!(cache.slots.is_empty());
}
