use super::*;
impl Shared {
    pub(super) fn route(&self, q: Request) -> Vec<u8> {
        let reject = |s| response(s, &[], &[]);
        if !self.running()
            || q.headers.get("host") != Some(&self.address.to_string())
            || q.query.is_some()
        {
            return reject(403);
        }
        let send = |mime: &str, body: Vec<u8>| {
            let (bytes, mut h) = encode_body(&q, body);
            if mime == "image/png" {
                // The bundled public client logos recur in every session list.
                h.push(("Cache-Control", "private, max-age=86400".into()));
            }
            // Only the fixed, empty preview document can be framed. It
            // cannot run scripts, submit forms, navigate or use the network.
            let paper = q.method == "GET" && q.path == "/paper.html";
            let policy = if paper {
                "default-src 'none'; sandbox allow-same-origin; base-uri 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; form-action 'none'; object-src 'none'"
            } else {
                "default-src 'none'; base-uri 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; frame-src 'self'; frame-ancestors 'none'; form-action 'none'; object-src 'none'"
            };
            h.extend([
                ("Content-Type", mime.into()),
                ("Referrer-Policy", "no-referrer".into()),
                ("X-Content-Type-Options", "nosniff".into()),
                (
                    "X-Frame-Options",
                    if paper { "SAMEORIGIN" } else { "DENY" }.into(),
                ),
                ("Cross-Origin-Resource-Policy", "same-origin".into()),
                ("Content-Security-Policy", policy.into()),
            ]);
            response(200, &h, &bytes)
        };
        if q.method == "GET" {
            return match self.files.iter().find(|(name, _, _)| *name == q.path) {
                Some((_, mime, bytes)) => send(mime, bytes.to_vec()),
                None => reject(404),
            };
        }
        if q.method != "POST"
            || q.headers.get("origin") != Some(&self.origin)
            || !q
                .headers
                .get("content-type")
                .is_some_and(|v| v == "application/json")
        {
            return reject(403);
        }
        let Ok(body) = serde_json::from_slice::<Value>(&q.body) else {
            return reject(400);
        };
        let reply = |value: Value| {
            send(
                "application/json; charset=utf-8",
                value.to_string().into_bytes(),
            )
        };
        let mut a = self.access.lock().unwrap_or_else(PoisonError::into_inner);
        if q.path == "/pair" {
            let Some(t) = a.ticket.as_mut() else {
                return reject(410);
            };
            if t.tries >= 6 || t.created.elapsed().as_secs() >= PAIR_SECONDS {
                return reject(410);
            }
            t.tries += 1;
            if !secret(body["code"].as_str().unwrap_or_default(), &t.code) {
                return reject(401);
            }
            a.ticket = None;
            let key = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
            if a.sessions.len() >= 6 {
                a.sessions.pop_front();
            }
            a.sessions.push_back(key.clone());
            return reply(json!({"key":key}));
        }
        let Some(key) = q.bearer() else {
            return reject(401);
        };
        if !a.sessions.iter().any(|k| secret(k, key)) {
            return reject(401);
        }
        let op = match q.path.as_str() {
            "/logout" => {
                a.sessions.retain(|k| k != key);
                return reply(json!({}));
            }
            "/status" => {
                return reply(
                    json!({"writable":self.write,"remote":self.tls.is_some(),"seconds":self.deadline.saturating_duration_since(Instant::now()).as_secs()}),
                )
            }
            "/preview" if self.tls.is_none() => "preview",
            "/sessions" | "/children" | "/history" | "/stats" | "/traffic" | "/targets" => {
                &q.path[1..]
            }
            "/send" | "/relay" if self.write => &q.path[1..],
            _ => return reject(403),
        };
        // Reserve before delivery. A timed-out browser must not duplicate a task.
        let mut reserved = None;
        if matches!(op, "send" | "relay") {
            let Some(id) = body["requestId"]
                .as_str()
                .filter(|v| Uuid::parse_str(v).is_ok())
            else {
                return reject(400);
            };
            let id = format!("{key}:{op}:{id}");
            if let Some((_, v)) = a.receipts.iter().find(|(seen, _)| *seen == id) {
                return reply(v.clone());
            }
            if a.receipts.len() >= 4096 {
                return reply(json!({"error":"本轮已达到发送上限，请重开控制台"}));
            }
            a.receipts.push_back((
                id.clone(),
                json!({"state":"uncertain","reason":"已经提交，等待客户端回执，请勿重复发送。"}),
            ));
            reserved = Some(id);
        }
        drop(a);
        let result = match (self.api)(op, body, &self.stopped) {
            Ok(v) => v,
            Err(e) => json!({"error":e}),
        };
        if let Some(id) = reserved {
            let mut a = self.access.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some((_, v)) = a.receipts.iter_mut().find(|(seen, _)| *seen == id) {
                *v = result.clone();
            }
        }
        reply(result)
    }
}
fn secret(left: &str, right: &str) -> bool {
    left.len() == right.len()
        && left
            .bytes()
            .zip(right.bytes())
            .fold(0, |a, (l, r)| a | (l ^ r))
            == 0
}
