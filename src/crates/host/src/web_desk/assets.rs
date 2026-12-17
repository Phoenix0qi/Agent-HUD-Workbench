use super::Files;
pub(super) const FILES: Files = &[
    (
        "/reader.js",
        "text/javascript; charset=utf-8",
        include_bytes!("reader.js"),
    ),
    (
        "/tree.js",
        "text/javascript; charset=utf-8",
        include_bytes!("tree.js"),
    ),
    (
        "/preview.js",
        "text/javascript; charset=utf-8",
        include_bytes!("preview.js"),
    ),
    (
        "/paper.html",
        "text/html; charset=utf-8",
        include_bytes!("paper.html"),
    ),
    (
        "/preview.css",
        "text/css; charset=utf-8",
        include_bytes!("preview.css"),
    ),
    (
        "/codex.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/chatgpt.png"),
    ),
    (
        "/deepseek.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/deepseek.png"),
    ),
    (
        "/antigravity.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/antigravity.png"),
    ),
    (
        "/claude.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/claude.png"),
    ),
    (
        "/hermes.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/hermes.png"),
    ),
    (
        "/opencode.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/opencode.png"),
    ),
    (
        "/pi.png",
        "image/png",
        include_bytes!("../../../../packages/hud/src/assets/pi.png"),
    ),
    (
        "/",
        "text/html; charset=utf-8",
        include_bytes!("index.html"),
    ),
    (
        "/desk.css",
        "text/css; charset=utf-8",
        include_bytes!("desk.css"),
    ),
    (
        "/desk.js",
        "text/javascript; charset=utf-8",
        include_bytes!("desk.js"),
    ),
    (
        "/view.js",
        "text/javascript; charset=utf-8",
        include_bytes!("view.js"),
    ),
    (
        "/handoff.js",
        "text/javascript; charset=utf-8",
        include_bytes!("handoff.js"),
    ),
    ("/mark.svg", "image/svg+xml", include_bytes!("mark.svg")),
];
