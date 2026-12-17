//! Short-lived, single-user Web console. Separate sockets and credentials
//! from Agent HUD Remote. Only the desktop can mint a login or grant writes.
use crate::{
    http::{encode_body, response, Parse, Request},
    identity::Identity,
    Result,
};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex, PoisonError,
    },
    time::{Duration, Instant},
};
use uuid::Uuid;

pub type Files = &'static [(&'static str, &'static str, &'static [u8])];
pub type Handler = Arc<dyn Fn(&str, Value, &AtomicBool) -> Result<Value> + Send + Sync>;
const PAIR_SECONDS: u64 = 180;
const LIMIT: usize = 12;
pub fn interfaces() -> Vec<String> {
    crate::os::addresses()
        .into_iter()
        .filter(|a| a.parse::<Ipv4Addr>().is_ok_and(|v| v.is_private()))
        .collect()
}
pub fn address_qr(url: &str) -> Result<String> {
    let code = qrcode::QrCode::new(url).map_err(|e| e.to_string())?;
    Ok(code
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(170, 170)
        .build())
}
struct Ticket {
    code: String,
    created: Instant,
    tries: u8,
}
struct Access {
    ticket: Option<Ticket>,
    sessions: VecDeque<String>,
    receipts: VecDeque<(String, Value)>,
}
struct Shared {
    stopped: AtomicBool,
    open: AtomicUsize,
    deadline: Instant,
    tls: Option<Identity>,
    address: SocketAddr,
    origin: String,
    write: bool,
    access: Mutex<Access>,
    files: Files,
    api: Handler,
}
pub struct Desk(Arc<Shared>);
impl Drop for Desk {
    fn drop(&mut self) {
        self.0.stopped.store(true, Ordering::Release);
    }
}
impl Desk {
    pub fn local(files: Files, api: Handler) -> Result<Self> {
        Self::listen(Ipv4Addr::LOCALHOST, None, true, files, api)
    }
    pub fn remote(
        ip: Ipv4Addr,
        identity: Identity,
        write: bool,
        files: Files,
        api: Handler,
    ) -> Result<Self> {
        if !interfaces().contains(&ip.to_string()) {
            return Err("请选择本机可用的局域网地址".into());
        }
        Self::listen(ip, Some(identity), write, files, api)
    }
    fn listen(
        ip: Ipv4Addr,
        tls: Option<Identity>,
        write: bool,
        files: Files,
        api: Handler,
    ) -> Result<Self> {
        if !ip.is_loopback() && tls.is_none() {
            return Err("局域网需要 HTTPS".into());
        }
        let listener = TcpListener::bind((ip, 0)).map_err(|e| e.to_string())?;
        let address = listener.local_addr().map_err(|e| e.to_string())?;
        let (scheme, hours) = if tls.is_some() {
            ("https", 2)
        } else {
            ("http", 8)
        };
        let state = Arc::new(Shared {
            stopped: AtomicBool::new(false),
            open: AtomicUsize::new(0),
            deadline: Instant::now() + Duration::from_secs(hours * 3600),
            tls,
            address,
            origin: format!("{scheme}://{address}"),
            write,
            access: Mutex::new(Access {
                ticket: None,
                sessions: VecDeque::new(),
                receipts: VecDeque::new(),
            }),
            files,
            api,
        });
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let shared = state.clone();
        std::thread::Builder::new()
            .name("hud-web".into())
            .spawn(move || {
                while shared.running() {
                    match listener.accept() {
                        Ok((socket, remote)) => {
                            if shared.open.load(Ordering::Acquire) >= LIMIT
                                || !(remote.ip().is_loopback()
                                    || shared.tls.is_some()
                                        && crate::os::nearby(
                                            remote.ip(),
                                            address.ip(),
                                            &crate::os::addresses(),
                                        ))
                            {
                                continue;
                            }
                            shared.open.fetch_add(1, Ordering::AcqRel);
                            let s = shared.clone();
                            if std::thread::Builder::new()
                                .name("hud-web-request".into())
                                .spawn(move || {
                                    let _guard = Slot(&s.open);
                                    let _ = s.connection(socket);
                                })
                                .is_err()
                            {
                                shared.open.fetch_sub(1, Ordering::AcqRel);
                            }
                        }
                        Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(35))
                        }
                        Err(_) => break,
                    }
                }
                shared.stopped.store(true, Ordering::Release);
            })
            .map_err(|e| e.to_string())?;
        Ok(Self(state))
    }
    pub fn running(&self) -> bool {
        self.0.running()
    }
    pub fn port(&self) -> u16 {
        self.0.address.port()
    }
    pub fn url(&self) -> &str {
        &self.0.origin
    }
    pub fn ticket(&self) -> String {
        let mut code = Uuid::new_v4().simple().to_string();
        if self.0.tls.is_some() {
            code.truncate(12);
        }
        self.0
            .access
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .ticket = Some(Ticket {
            code: code.clone(),
            created: Instant::now(),
            tries: 0,
        });
        code
    }
    pub fn status(&self) -> Value {
        let a = self.0.access.lock().unwrap_or_else(PoisonError::into_inner);
        let ticket = a
            .ticket
            .as_ref()
            .filter(|t| t.tries < 6 && t.created.elapsed().as_secs() < PAIR_SECONDS);
        json!({"url":self.url(),"writable":self.0.write,"count":a.sessions.len(),"code":ticket.map(|t|t.code.as_str()),
    "fingerprint":self.0.tls.as_ref().map(|i|i.fingerprint.as_str()),"codeSeconds":ticket.map(|t|PAIR_SECONDS.saturating_sub(t.created.elapsed().as_secs())),
    "seconds":self.0.deadline.saturating_duration_since(Instant::now()).as_secs()})
    }
}
struct Slot<'a>(&'a AtomicUsize);
impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl Shared {
    fn running(&self) -> bool {
        !self.stopped.load(Ordering::Acquire) && Instant::now() < self.deadline
    }
    fn connection(&self, socket: TcpStream) -> std::io::Result<()> {
        socket.set_nonblocking(false)?;
        socket.set_read_timeout(Some(Duration::from_secs(5)))?;
        socket.set_write_timeout(Some(Duration::from_secs(10)))?;
        if let Some(identity) = &self.tls {
            let conn = rustls::ServerConnection::new(identity.tls.clone())
                .map_err(std::io::Error::other)?;
            let mut stream = rustls::StreamOwned::new(conn, socket);
            self.serve(&mut stream)?;
            stream.conn.send_close_notify();
            stream.flush()
        } else {
            self.serve(socket)
        }
    }
    fn serve(&self, mut s: impl Read + Write) -> std::io::Result<()> {
        let mut buf = Vec::new();
        let mut chunk = [0; 8192];
        let start = Instant::now();
        while self.running() && start.elapsed() < Duration::from_secs(10) {
            let n = s.read(&mut chunk)?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            if buf.len() > 160 * 1024
                || (buf.len() > 16384 && !buf[..16384].windows(4).any(|s| s == b"\r\n\r\n"))
            {
                break;
            }
            let reply = match Request::parse(&buf) {
                Parse::Incomplete => continue,
                Parse::Invalid => response(400, &[], &[]),
                Parse::Request(q) => self.route(q),
            };
            if self.running() {
                s.write_all(&reply)?;
                s.flush()?;
            }
            break;
        }
        Ok(())
    }
}
mod route;
#[cfg(test)]
mod tests;
