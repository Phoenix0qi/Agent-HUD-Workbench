use super::*;
mod tls;
const FILES: Files = &[("/", "text/html", b"ready")];
fn request(desk: &Desk, path: &str, key: &str, body: Value) -> (String, Value) {
    let body = body.to_string();
    let headers=format!("POST /{path} HTTP/1.1\r\nHost: {}\r\nOrigin: {}\r\nContent-Type: application/json\r\nAuthorization: Bearer {key}\r\nContent-Length: {}\r\n\r\n{body}",desk.0.address,desk.url(),body.len());
    let mut stream = TcpStream::connect(desk.0.address).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    stream.write_all(headers.as_bytes()).unwrap();
    let mut result = String::new();
    stream.read_to_string(&mut result).unwrap();
    let (head, body) = result.split_once("\r\n\r\n").unwrap();
    (head.into(), serde_json::from_str(body).unwrap_or_default())
}
#[test]
fn only_explicit_requests_and_single_use_logins_can_send() {
    let counter = Arc::new(AtomicUsize::new(0));
    let c = counter.clone();
    let desk = Desk::local(
        FILES,
        Arc::new(move |op, _, _| {
            assert_eq!(op, "send");
            c.fetch_add(1, Ordering::SeqCst);
            Ok(json!({"state":"queued"}))
        }),
    )
    .unwrap();
    let code = desk.ticket();
    assert!(request(&desk, "history", "", json!({})).0.contains("401"));
    let (headers, v) = request(&desk, "pair", "", json!({"code":code}));
    assert!(headers.contains("no-store") && headers.contains("frame-ancestors 'none'"));
    assert!(request(&desk, "pair", "", json!({"code":code}))
        .0
        .contains("410"));
    let key = v["key"].as_str().unwrap();
    assert!(request(&desk, "set_setting", key, json!({}))
        .0
        .contains("403"));
    for _ in 0..2 {
        assert_eq!(
            request(
                &desk,
                "send",
                key,
                json!({"requestId":"9b90ea35-0646-422a-870a-3235838ff83d"})
            )
            .1["state"],
            "queued"
        );
    }
    assert_eq!(counter.load(Ordering::SeqCst), 1);
    request(&desk, "logout", key, json!({}));
    assert!(request(&desk, "send", key, json!({})).0.contains("401"));
}
#[test]
fn readonly_foreign_origin_and_ticket_exhaustion() {
    let h: Handler = Arc::new(|_, _, _| panic!("unexpected access"));
    assert!(Desk::listen(Ipv4Addr::UNSPECIFIED, None, false, FILES, h.clone()).is_err());
    let d = Desk::listen(Ipv4Addr::LOCALHOST, None, false, FILES, h).unwrap();
    let old = d.ticket();
    for _ in 0..6 {
        assert!(request(&d, "pair", "", json!({"code":"wrong"}))
            .0
            .contains("401"));
    }
    assert!(request(&d, "pair", "", json!({"code":old}))
        .0
        .contains("410"));
    let code = d.ticket();
    let v = request(&d, "pair", "", json!({"code":code})).1;
    let key = v["key"].as_str().unwrap();
    for op in ["send", "relay"] {
        assert!(request(&d, op, key, json!({})).0.contains("403"));
    }
    for (host, origin) in [
        (d.0.address.to_string(), "https://unknown"),
        ("unknown:3333".into(), d.url()),
    ] {
        let Parse::Request(q)=Request::parse(format!("POST /status HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nContent-Type: application/json\r\nAuthorization: Bearer {key}\r\nContent-Length: 2\r\n\r\n{{}}").as_bytes()) else{panic!()};
        assert!(d.0.route(q).starts_with(b"HTTP/1.1 403"));
    }
}
