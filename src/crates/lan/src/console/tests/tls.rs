//! Exercise remote HTTPS exclusively on loopback, with a fresh in-memory
//! key. No native key store, LAN address or real agent is accessed.
use super::*;
mod browser;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
use rustls::pki_types::PrivateKeyDer;

use crate::identity::certificate;

fn ephemeral() -> Identity {
    let random = ring::rand::SystemRandom::new();
    let algorithm = &ECDSA_P256_SHA256_ASN1_SIGNING;
    let key = EcdsaKeyPair::generate_pkcs8(algorithm, &random).unwrap();
    let pair = EcdsaKeyPair::from_pkcs8(algorithm, key.as_ref(), &random).unwrap();
    let cert = certificate::certificate(pair.public_key().as_ref(), "loopback", |data| {
        Ok(pair.sign(&random, data).unwrap().as_ref().to_vec())
    })
    .unwrap();
    let signing = rustls::crypto::ring::sign::any_ecdsa_type(&PrivateKeyDer::Pkcs8(
        key.as_ref().to_vec().into(),
    ))
    .unwrap();
    Identity::from_signer(cert, signing).unwrap()
}

fn client(desk: &Desk) -> rustls::StreamOwned<rustls::ClientConnection, TcpStream> {
    let cert = desk.0.tls.as_ref().unwrap().certificate.clone();
    let mut roots = rustls::RootCertStore::empty();
    roots.add(cert.into()).unwrap();
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_root_certificates(roots)
    .with_no_client_auth();
    let socket = TcpStream::connect(desk.0.address).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    let connection = rustls::ClientConnection::new(
        Arc::new(config),
        "agenthud-loopback.local".try_into().unwrap(),
    )
    .unwrap();
    let mut tls = rustls::StreamOwned::new(connection, socket);
    tls.conn.complete_io(&mut tls.sock).unwrap();
    assert_eq!(
        tls.conn.protocol_version(),
        Some(rustls::ProtocolVersion::TLSv1_3)
    );
    tls
}

fn wire_request(desk: &Desk, op: &str, key: &str, value: Value) -> String {
    let body = value.to_string();
    format!(
        "POST /{op} HTTP/1.1\r\nHost: {}\r\nOrigin: {}\r\nContent-Type: application/json\r\n\
        Authorization: Bearer {key}\r\nContent-Length: {}\r\n\r\n{body}",
        desk.0.address,
        desk.url(),
        body.len()
    )
}

fn post(desk: &Desk, op: &str, key: &str, value: Value) -> (u16, Value) {
    let mut stream = client(desk);
    stream
        .write_all(wire_request(desk, op, key, value).as_bytes())
        .unwrap();
    stream.flush().unwrap();
    let mut raw = String::new();
    stream.read_to_string(&mut raw).unwrap();
    let (head, body) = raw.split_once("\r\n\r\n").unwrap();
    assert!(head.contains("Cache-Control: no-store"));
    let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
    (status, serde_json::from_str(body).unwrap_or_default())
}

fn stop(desk: Desk) {
    let addr = desk.0.address;
    let state = desk.0.clone();
    drop(desk);
    assert!(!state.running());
    let until = Instant::now() + Duration::from_secs(3);
    while TcpStream::connect_timeout(&addr, Duration::from_millis(100)).is_ok() {
        assert!(Instant::now() < until, "HTTPS socket was not closed");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn certificate_pairing_permissions_and_shutdown_over_real_tls() {
    for writable in [false, true] {
        let writes = Arc::new(AtomicUsize::new(0));
        let count = writes.clone();
        let handler: Handler = Arc::new(move |op, _, _| {
            if op == "history" {
                return Ok(json!({"messages":["中文历史"]}));
            }
            assert!(matches!(op, "send" | "relay"));
            count.fetch_add(1, Ordering::SeqCst);
            Ok(json!({"state":"queued"}))
        });
        let identity = ephemeral();
        let fingerprint = identity.fingerprint.clone();
        let desk = Desk::listen(
            Ipv4Addr::LOCALHOST,
            Some(identity),
            writable,
            FILES,
            handler,
        )
        .unwrap();
        assert!(desk.url().starts_with("https://127.0.0.1:"));
        let stale = desk.ticket();
        let code = desk.ticket();
        assert_eq!(code.len(), 12);
        assert_eq!(desk.status()["fingerprint"], fingerprint);
        assert!(desk.status()["seconds"].as_u64().unwrap() <= 7200);
        assert_eq!(post(&desk, "pair", "", json!({"code":stale})).0, 401);
        let (status, auth) = post(&desk, "pair", "", json!({"code":code}));
        assert_eq!(status, 200);
        assert_eq!(desk.status()["count"], 1);
        assert!(desk.status()["code"].is_null());
        assert_eq!(post(&desk, "pair", "", json!({"code":code})).0, 410);
        let key = auth["key"].as_str().unwrap();
        let rights = post(&desk, "status", key, json!({})).1;
        assert_eq!(rights["remote"], true);
        assert_eq!(
            post(
                &desk,
                "preview",
                key,
                json!({"id":"sample","key":"fake","local":true})
            )
            .0,
            403
        );
        assert_eq!(rights["writable"], writable);
        assert_eq!(
            post(&desk, "history", key, json!({})).1["messages"][0],
            "中文历史"
        );
        for op in ["send", "relay"] {
            let id = Uuid::new_v4().to_string();
            for _ in 0..2 {
                let (status, receipt) =
                    post(&desk, op, key, json!({"requestId":id,"text":"中文排队"}));
                assert_eq!(status, if writable { 200 } else { 403 });
                if writable {
                    assert_eq!(receipt["state"], "queued");
                }
            }
        }
        assert_eq!(writes.load(Ordering::SeqCst), if writable { 2 } else { 0 });
        // Stopping the desk must also reject a late request on an existing
        // encrypted connection that has not sent its HTTP headers yet.
        let mut late = client(&desk);
        let request = wire_request(
            &desk,
            "send",
            key,
            json!({"requestId":Uuid::new_v4().to_string(),"text":"中文排队"}),
        );
        stop(desk);
        let _ = late.write_all(request.as_bytes());
        let _ = late.flush();
        let mut result = Vec::new();
        let _ = late.read_to_end(&mut result);
        assert!(result.is_empty());
        assert_eq!(writes.load(Ordering::SeqCst), if writable { 2 } else { 0 });
    }
}
