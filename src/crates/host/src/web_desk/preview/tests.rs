use super::*;
use std::fs;

fn sample(root: &Path, text: &str) -> (Value, Value) {
    let page = json!({"session":{"id":"a","source":"codex","cwd":root},
 "messages":[{"id":"m","role":"assistant","text":text}]});
    (page, json!({"id":"a","source":"codex","before":300}))
}

#[test]
fn only_a_link_from_the_matching_assistant_page_can_open() {
    let tmp = tempfile::Builder::new()
        .prefix("hud-project-")
        .tempdir()
        .unwrap();
    let root = tmp.path().join("workspace");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("复核 a.md"), "## 通过").unwrap();
    let (mut page, mut a) = sample(&root, "[读报告](<复核%20a.md>)");
    describe(&mut page, &a, true);
    let f = &page["messages"][0]["files"][0];
    assert_eq!(f["name"], "复核 a.md");
    assert_eq!(f["before"], 300);
    assert!(!f.to_string().contains("workspace"));
    a["key"] = f["key"].clone();
    a["path"] = json!("../../ignored.ini");
    assert_eq!(open(&page, &a).unwrap()["data"], "## 通过");
    let mut lan = page.clone();
    describe(&mut lan, &a, false);
    assert!(lan["messages"][0]["files"].is_null());
    let mut bad = a.clone();
    bad["source"] = json!("claude");
    assert!(open(&page, &bad).is_err());
    bad = a.clone();
    bad["id"] = json!("b");
    assert!(open(&page, &bad).is_err());
    bad = a.clone();
    bad["key"] = json!("0".repeat(64));
    assert!(open(&page, &bad).is_err());
    for role in ["user", "system", "tool", "developer"] {
        let mut p = page.clone();
        p["messages"][0]["role"] = role.into();
        assert!(open(&p, &a).is_err());
        describe(&mut p, &a, true);
        assert!(p["messages"][0]["files"].is_null());
    }
    let mut p = page.clone();
    p["messages"][0]["isPrompt"] = true.into();
    assert!(open(&p, &a).is_err());
    page["messages"][0]["text"] = "changed".into();
    assert!(open(&page, &a).is_err());
}

#[test]
fn rejects_escapes_device_names_and_confusing_markdown() {
    let t = tempfile::Builder::new()
        .prefix("hud-project-")
        .tempdir()
        .unwrap();
    let r = t.path().join("demo");
    for name in [
        "../test.md",
        "http://host/page.html",
        "//host/a.md",
        r"\\share\a.md",
        "..%5csecret.html",
        "file://machine/x.txt",
        ".git/keys.md",
        "%2E%2E/hidden.txt",
        "folder:evil.png",
        "con.md",
        "aux.html",
        "other.txt::$DATA",
        "page.hta",
        "image.svg",
        "x.js",
        "a.txt%00.png",
        "%2f%2fhost/x.txt",
    ] {
        let (p, _) = sample(&r, &format!("[test]({name})"));
        assert!(links(&r, &p["messages"][0]).is_empty(), "{name}");
    }
    let (p, _) = sample(
        &r,
        &format!(
            "~~~\n[skip](skip.md)\n~~~\n![图](<{}>)\n[z]({})\nfile.md",
            r.join("a (b).png").display(),
            "汉".repeat(3021)
        ),
    );
    assert_eq!(links(&r, &p["messages"][0]).len(), 1);
}

#[test]
fn enforces_type_size_and_link_limits_on_the_open_handle() {
    let t = tempfile::Builder::new()
        .prefix("hud-project-")
        .tempdir()
        .unwrap();
    let r = t.path().join("work");
    fs::create_dir(&r).unwrap();
    let (mut page, mut a) = sample(&r, "![图](image.png) [报告](page.html) [文件](hidden.txt)");
    fs::write(r.join("image.png"), "fake").unwrap();
    fs::write(r.join("page.html"), vec![b'x'; MAX_TEXT + 1]).unwrap();
    fs::write(t.path().join("secret.txt"), "other").unwrap();
    fs::hard_link(t.path().join("secret.txt"), r.join("hidden.txt")).unwrap();
    describe(&mut page, &a, true);
    assert_eq!(page["messages"][0]["files"].as_array().unwrap().len(), 3);
    for i in 0..3 {
        a["key"] = page["messages"][0]["files"][i]["key"].clone();
        assert!(open(&page, &a).is_err());
    }
    fs::write(r.join("page.html"), "<script>noop()</script>").unwrap();
    a["key"] = page["messages"][0]["files"][1]["key"].clone();
    assert_eq!(open(&page, &a).unwrap()["kind"], "html");
}
