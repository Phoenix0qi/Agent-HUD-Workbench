//! Uses the production browser resources through Desk::listen on loopback.
//! All session data and write receipts come from this test process.
use super::*;
use base64::Engine;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};

macro_rules! asset {
    ($path:literal) => {
        include_bytes!(concat!("../../../../../host/src/web_desk/", $path))
    };
}
const UI: Files = &[
    (
        "/tree.js",
        "text/javascript; charset=utf-8",
        asset!("tree.js"),
    ),
    (
        "/preview.js",
        "text/javascript; charset=utf-8",
        asset!("preview.js"),
    ),
    (
        "/reader.js",
        "text/javascript; charset=utf-8",
        asset!("reader.js"),
    ),
    (
        "/paper.html",
        "text/html; charset=utf-8",
        asset!("paper.html"),
    ),
    (
        "/preview.css",
        "text/css; charset=utf-8",
        asset!("preview.css"),
    ),
    ("/", "text/html; charset=utf-8", asset!("index.html")),
    ("/desk.css", "text/css; charset=utf-8", asset!("desk.css")),
    (
        "/desk.js",
        "text/javascript; charset=utf-8",
        asset!("desk.js"),
    ),
    (
        "/view.js",
        "text/javascript; charset=utf-8",
        asset!("view.js"),
    ),
    ("/mark.svg", "image/svg+xml", asset!("mark.svg")),
    (
        "/codex.png",
        "image/png",
        include_bytes!("../../../../../../packages/hud/src/assets/chatgpt.png"),
    ),
    (
        "/deepseek.png",
        "image/png",
        include_bytes!("../../../../../../packages/hud/src/assets/deepseek.png"),
    ),
];

#[test]
#[ignore = "requires Node, Playwright and Edge on the build machine"]
fn tls_browser_permissions_and_disconnect() {
    for write in [false, true] {
        let calls = Arc::new(AtomicUsize::new(0));
        let writes = calls.clone();
        let api: Handler = Arc::new(move |op, args, _| {
            let now = chrono::Utc::now();
            let sample = json!({"id":"a","title":"核对多端会话进度","source":"codex","lastMessageAt":now,
                "project":"test","modelName":"Codex","tokens":23000,"state":"idle"});
            Ok(match op {
                "sessions" => {
                    json!({"items":[sample],"total":1,"sources":["codex"],"projects":["test"],
                    "projectLabels":{"test":"多端联调"}})
                }
                "targets" => json!({"sessions":[
                    {"id":"a","title":"核对多端会话进度","client":"codex","reachable":true},
                    {"id":"b","title":"复核实验材料","client":"deepseek","reachable":true}],
                    "starts":[{"client":"codex","withoutFolder":true}]}),
                "history" => json!({"messages":[
                    {"id":"p","isPrompt":true,"text":"整理刚才的检查结果。","timestamp":now},
                    {"id":"q","isPrompt":false,"text":"**联调记录**\n已整理会话，等待核对。","timestamp":now}]}),
                "stats" => {
                    let buckets: Vec<_> = (0..24)
                        .map(|i| {
                            json!({"timestamp":now - chrono::Duration::hours(23-i),
                               "selectedTokens":if i == 0 {0} else {120 + ((i * 13) % 23) * 80}})
                        })
                        .collect();
                    json!({"sessionCount":1, "totals":{"selectedTokens":23000},
                        "providers":[{"id":"codex","name":"Codex","selectedTokens":23000}],
                        "buckets":buckets})
                }
                "traffic" => json!({"enabled":true,"messages":[]}),
                "send" => {
                    assert!(write);
                    assert_eq!(args["target"]["sessionId"], "a");
                    assert_eq!(args["text"], "远程中文回复");
                    writes.fetch_add(1, Ordering::SeqCst);
                    json!({"state":"queued"})
                }
                "relay" => {
                    assert!(write);
                    assert_eq!(args["from"]["client"], "codex");
                    assert_eq!(args["target"]["client"], "deepseek");
                    assert_eq!(args["text"], "转交复核");
                    assert_eq!(args["reply"], true);
                    writes.fetch_add(1, Ordering::SeqCst);
                    json!({"state":"queued"})
                }
                _ => return Err(format!("Unexpected request: {op}")),
            })
        });
        let identity = ephemeral();
        let cert = base64::engine::general_purpose::STANDARD.encode(&identity.certificate);
        let desk = Desk::listen(Ipv4Addr::LOCALHOST, Some(identity), write, UI, api).unwrap();
        let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src/console/tests/tls/paired.cjs");
        let mut child = Command::new("node")
            .arg(script)
            .env("HUD_TLS_URL", desk.url())
            .env("HUD_TLS_CODE", desk.ticket())
            .env("HUD_TLS_CERT", cert)
            .env("HUD_TLS_WRITE", write.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut reader = BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert_eq!(line.trim(), "ready-for-disconnect");
        assert_eq!(desk.status()["count"], 1);
        assert_eq!(calls.load(Ordering::SeqCst), if write { 2 } else { 0 });
        stop(desk);
        child.stdin.take().unwrap().write_all(b"closed\n").unwrap();
        assert!(child.wait().unwrap().success());
    }
}
