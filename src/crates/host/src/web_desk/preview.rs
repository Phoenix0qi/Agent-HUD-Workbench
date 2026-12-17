//! A preview selector is a digest of an assistant link on a specific page,
//! never a path from the request. A click reads the page again and matches
//! the digest before inspecting the filesystem. Listing messages does no I/O.
mod files;
#[cfg(test)]
mod tests;
use base64::Engine;
use percent_encoding::percent_decode_str;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};

const UNAVAILABLE: &str = "无法预览该文件。请确认文件仍在项目内，或选择本地文件。";
const MAX_FILE: usize = 6 * 1024 * 1024;
const MAX_TEXT: usize = 1024 * 1024;

struct Link {
    key: String,
    path: PathBuf,
    kind: &'static str,
    name: String,
    reference: String,
}

fn media(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "md" | "markdown" => Some("markdown"),
        "htm" | "html" => Some("html"),
        "txt" => Some("text"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

// Reject device names, alternate streams, absolute network paths and hidden
// components lexically, before even asking Windows whether they exist.
fn safe_component(name: &str) -> bool {
    let base = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let device = matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || (base.starts_with("COM") || base.starts_with("LPT"))
        && base.chars().count() == 4
        && base.ends_with(|c: char| c.is_ascii_digit() || "¹²³".contains(c));
    !device
        && !name.starts_with('.')
        && !name.ends_with([' ', '.'])
        && !name.contains([':', '?', '*', '<', '>', '|', '"'])
        && !name
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}

fn local_path(s: &str) -> Option<PathBuf> {
    let path = s
        .strip_prefix(r"\\?\")
        .filter(|rest| rest.as_bytes().get(1) == Some(&b':'))
        .unwrap_or(s);
    let clean = path.replace('\\', "/");
    if clean.starts_with("//") || clean.contains('\0') {
        return None;
    }
    let path = PathBuf::from(&clean);
    if path.components().any(|c| match c {
        Component::ParentDir => true,
        Component::Normal(n) => !n.to_str().is_some_and(safe_component),
        Component::Prefix(p) => !matches!(p.kind(), std::path::Prefix::Disk(_)),
        _ => false,
    }) {
        return None;
    }
    Some(path)
}

fn root(page: &Value, args: &Value) -> Option<PathBuf> {
    let session = &page["session"];
    for field in ["source", "id"] {
        if !args[field]
            .as_str()
            .is_some_and(|s| !s.is_empty() && session[field] == s)
        {
            return None;
        }
    }
    let path = local_path(session["cwd"].as_str()?)?;
    if !path.is_absolute() || path.parent().is_none() {
        return None;
    }
    for key in [
        "USERPROFILE",
        "HOME",
        "SystemRoot",
        "PROGRAMDATA",
        "APPDATA",
        "LOCALAPPDATA",
    ] {
        if std::env::var_os(key).is_some_and(|p| Path::new(&p) == path) {
            return None;
        }
    }
    Some(path)
}

fn relative(root: &Path, dest: &str) -> Option<PathBuf> {
    if dest.len() > 2048 {
        return None;
    }
    let clean = dest.split(['?', '#']).next()?;
    let mut raw = percent_decode_str(clean).decode_utf8().ok()?;
    if let Some(url) = raw.strip_prefix("file://") {
        if !url.starts_with('/') || url.starts_with("//") {
            return None;
        }
        raw = url.to_owned().into();
    }
    if raw.starts_with('/') && raw.as_bytes().get(2) == Some(&b':') {
        raw = raw[1..].to_owned().into()
    }
    let path = local_path(&raw)?;
    let path = if path.is_absolute() {
        path.strip_prefix(root).ok()?.to_owned()
    } else {
        path
    };
    if path.as_os_str().is_empty()
        || path
            .components()
            .any(|c| !matches!(c, Component::CurDir | Component::Normal(_)))
    {
        return None;
    }
    Some(path)
}

fn links(root: &Path, msg: &Value) -> Vec<Link> {
    let mut links = Vec::new();
    if msg["isPrompt"] == true || msg["role"] != "assistant" || !msg["toolCall"].is_null() {
        return links;
    }
    let Some(text) = msg["text"].as_str() else {
        return links;
    };
    let mut fence = None;
    for line in text.lines() {
        let trim = line.trim_start();
        if let Some(marker) = ["\x60\x60\x60", "~~~"]
            .iter()
            .find(|&&s| trim.starts_with(s))
        {
            fence = if fence == Some(*marker) {
                None
            } else {
                Some(*marker)
            };
            continue;
        }
        if fence.is_some() {
            continue;
        }
        // Accept explicit Markdown destinations, including <path with spaces>.
        let mut rest = line;
        while let Some((label, tail)) = rest.split_once("](") {
            rest = tail;
            if !label.contains('[') {
                continue;
            }
            let (start, end) = if let Some(t) = tail.strip_prefix('<') {
                (t, ">)")
            } else {
                (tail, ")")
            };
            let Some(n) = start
                .as_bytes()
                .windows(end.len())
                .take(2049)
                .position(|s| s == end.as_bytes())
            else {
                continue;
            };
            let dest = &start[..n];
            rest = &start[n + end.len()..];
            let Some(path) = relative(root, dest.trim()) else {
                continue;
            };
            let Some(kind) = media(&path) else { continue };
            if links.iter().any(|l: &Link| l.path == path) {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let key = format!(
                "{:x}",
                Sha256::digest(json!([root, msg["id"], msg["timestamp"], path]).to_string())
            );
            links.push(Link {
                key,
                kind,
                name: name.to_owned(),
                reference: dest.to_owned(),
                path,
            });
            if links.len() == 12 {
                return links;
            }
        }
    }
    links
}

pub(super) fn describe(page: &mut Value, args: &Value, local: bool) {
    let base = local.then(|| root(page, args)).flatten();
    let mut left = 60;
    for msg in page["messages"].as_array_mut().into_iter().flatten() {
        if let Some(obj) = msg.as_object_mut() {
            obj.remove("files");
        }
        if left == 0 {
            continue;
        }
        if let Some(path) = &base {
            let files=links(path,msg).into_iter().take(left).map(|link|{
                json!({"key":link.key,"name":link.name,"kind":link.kind,"reference":link.reference,"before":args["before"].as_u64()})
            }).collect::<Vec<_>>();
            if !files.is_empty() {
                left -= files.len();
                msg["files"] = files.into();
            }
        }
    }
}

pub(super) fn open(page: &Value, args: &Value) -> Result<Value, String> {
    let base = root(page, args).ok_or(UNAVAILABLE)?;
    let key = args["key"]
        .as_str()
        .filter(|s| s.len() == 64)
        .ok_or(UNAVAILABLE)?;
    let link = page["messages"]
        .as_array()
        .ok_or(UNAVAILABLE)?
        .iter()
        .flat_map(|m| links(&base, m))
        .find(|l| l.key == key)
        .ok_or(UNAVAILABLE)?;
    let image = link.kind.starts_with("image/");
    let bytes = files::read(&base, &link.path, if image { MAX_FILE } else { MAX_TEXT })?;
    let data = if image {
        let valid = match link.kind {
            "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg" => bytes.starts_with(&[255, 216, 255]),
            "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
            _ => false,
        };
        if !valid {
            return Err("文件内容和图片格式不匹配".into());
        }
        base64::engine::general_purpose::STANDARD.encode(bytes)
    } else {
        if bytes.contains(&0) {
            return Err("仅支持 UTF-8 文本".into());
        }
        String::from_utf8(bytes).map_err(|_| "仅支持 UTF-8 文本")?
    };
    Ok(json!({"name":link.name,"kind":link.kind,"data":data}))
}
