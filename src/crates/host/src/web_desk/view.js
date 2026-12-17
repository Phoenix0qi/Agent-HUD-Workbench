// Render endpoint text via textContent only. No HTML, embedded remote content or automatic navigation.
export const $ = (id) => document.getElementById(id);
export function el(tag, cls = "", text = "") {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.textContent = text;
  return n;
}
export function btn(label, action, cls = "") {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = action;
  return b;
}
export function build(tag, cls, ...nodes) {
  const n = el(tag, cls);
  n.append(...nodes);
  return n;
}
const paths = {
  chat: "M4 4h16v13H9l-5 4z M8 9h8m-8 4h5",
  route: "M3 7h17l-4-4m5 14H4l4 4",
  chart: "M4 20V12m8 8V4m8 16V9",
  refresh: "M20 11a8 8 0 1 0-2 6M20 5v6h-6",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
  exit: "M10 3H4v18h6m-1-9h12l-4-4m4 4-4 4",
  find: "M16 10a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 1 1 13.6 0M14 15l6 6",
  up: "M12 20V4m-7 7 7-7 7 7",
  down: "M12 4v16m-7-7 7 7 7-7",
  arrow: "M6 18 18 6M6 6h12v12",
  plus: "M5 12h14M12 5v14",
  back: "M19 12H4l7-7m-7 7 7 7",
  x: "M6 6l12 12M6 18 18 6",
  rail: "M3 4h18v16H3zM15 4v16",
};
export function icons() {
  for (const i of document.querySelectorAll("[data-i]")) {
    const ns = "http://www.w3.org/2000/svg",
      s = document.createElementNS(ns, "svg"),
      p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24");
    p.setAttribute("d", paths[i.dataset.i]);
    s.append(p);
    i.append(s);
  }
}
export function select(n, entries, picked) {
  const options = entries.map(
    ([id, name]) => new Option(name, id, false, id === picked),
  );
  n.replaceChildren(...options);
  n.disabled = !options.length;
}
const names = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
  deepseek: "DeepSeek",
  pi: "Pi",
  opencode: "OpenCode",
  hermes: "Hermes",
};
export const agent = (id) => names[id] || id || "未知";
export function mark(id) {
  const m = el("span", "mark", agent(id).slice(0, 1).toUpperCase());
  if (Object.hasOwn(names, id)) {
    const img = el("img");
    img.src = "/" + id + ".png";
    img.alt = agent(id);
    img.draggable = false;
    m.replaceChildren(img);
  }
  m.dataset.agent = id;
  m.title = agent(id);
  return m;
}
export const fmt = (n) =>
  n == null
    ? "—"
    : new Intl.NumberFormat("en", {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(n);
export const exact = (n) => (n == null ? "—" : n.toLocaleString("zh-CN"));
export const time = (v, date = false) => {
  if (!v) return "—";
  const d = new Date(v);
  if (!Number.isFinite(+d)) return "—";
  const day = date || d.toDateString() !== new Date().toDateString();
  return d.toLocaleString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(day ? { month: "2-digit", day: "2-digit" } : {}),
  });
};
const labels = {
  waiting: "待处理",
  waitingForApproval: "待处理",
  running: "运行中",
  idle: "空闲",
  unverified: "未确认",
  queued: "已排队",
  steered: "已送入当前回合",
  taken: "已接收",
  started: "已启动",
  delivered: "已送达",
  expired: "已过期",
  refused: "未送达",
  failed: "投递失败",
  uncertain: "待核对",
  completed: "已完成",
  answered: "已答复",
};
export const state = (v) => labels[v] || v || "未知";
export function badge(v) {
  const b = el("small", "badge", state(v));
  b.dataset.status = v;
  return b;
}
export const key = (row) =>
  JSON.stringify([row?.source ?? row?.client, row?.id ?? row?.sessionId]);
export function textBlock(text, rich = true) {
  const block = el("div", "bodyText");
  if (!rich) {
    block.textContent = text;
    return block;
  }
  // Deliberately small Markdown subset. Code and inline text stay inert.
  const chunks = text.split(new RegExp("^\x60\x60\x60[^\\n]*\\n?", "gm"));
  for (const [i, chunk] of chunks.entries()) {
    if (!chunk) continue;
    if (i % 2) {
      block.append(el("pre", "", chunk.trimEnd()));
      continue;
    }
    for (const line of chunk.split("\n")) {
      const m = /^(#{1,5} |> |[-*] )/.exec(line);
      const item = el(
        m?.[1].startsWith("#") ? "h4" : "div",
        m?.[1] === "> " ? "quote" : "",
      );
      if (m && !item.className && item.tagName === "DIV") item.append("•  ");
      const parts = line
        .slice(m?.[0].length || 0)
        .split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g);
      for (const p of parts) {
        if (p.startsWith("**") && p.endsWith("**") && p.length > 4)
          item.append(el("strong", "", p.slice(2, -2)));
        else if (p.startsWith("\x60") && p.endsWith("\x60") && p.length > 2)
          item.append(el("code", "", p.slice(1, -1)));
        else item.append(p);
      }
      if (!line) item.append(el("br"));
      block.append(item);
    }
  }
  return block;
}
export function renderRoute(m, open, mini = false, replies) {
  const link = (v) => {
    const b = btn(
      v.title || v.sessionId || "等待会话",
      () => open(v),
      "routeLink",
    );
    b.title = agent(v.client) + " · " + b.textContent;
    b.disabled = !v.sessionId;
    b.prepend(mark(v.client));
    return b;
  };
  const head = build(
    "div",
    "routeHead",
    el("time", "", time(m.sentAtMs)),
    el("small", "", m.replyTo ? "回信" : m.kind === "start" ? "新建" : "转交"),
    badge(m.state),
  );
  const line = build(
    "div",
    "routeLine",
    link(m.from),
    el("span", "", mini ? "↓" : "→"),
    link(m.to),
  );
  const row = build("div", "routeRow", head, line);
  if (replies && m.repliedBy) {
    const reply = replies?.get(m.repliedBy);
    const status =
      reply && reply.replyTo === m.id && reply.state
        ? "回信 · " + state(reply.state)
        : "有回信 · 投递待核对";
    row.append(el("small", "replyState", status));
  }
  if (m.reason) row.append(el("small", "reason", m.reason));
  return row;
}
export function usage(data, days, mini) {
  const box = el("div", "usage");
  const n = data.totals?.selectedTokens || 0;
  const series = data.buckets || [];
  const peak = Math.max(1, ...series.map((v) => v.selectedTokens));
  const chart = el("div", "chart");
  for (const v of series) {
    const bar = el("meter");
    bar.min = 0;
    bar.max = peak;
    bar.value = v.selectedTokens;
    bar.title =
      time(v.timestamp, true) + " · " + exact(v.selectedTokens) + " Token";
    bar.setAttribute("aria-label", bar.title);
    chart.append(bar);
  }
  if (mini) {
    const total = el("strong", "", fmt(n));
    total.title = exact(n);
    box.append(el("small", "", "近 24 小时 · Token"), total, chart);
    return box;
  }
  const figures = el("div", "figures");
  for (const [label, value] of [
    ["Token 总量", n],
    ["活跃会话", data.sessionCount],
    ["缓存读取", data.totals?.tokens?.cacheRead],
    ["思考", data.totals?.tokens?.reasoning],
  ]) {
    const fig = build(
      "div",
      "",
      el("small", "", label),
      el("strong", "", fmt(value)),
    );
    fig.title = exact(value);
    figures.append(fig);
  }
  box.append(
    figures,
    build(
      "section",
      "graph",
      el("h3", "", days === 1 ? "每小时用量" : "每日用量"),
      chart,
      build(
        "div",
        "axis",
        el("small", "", time(series[0]?.timestamp, true)),
        el("small", "", "现在"),
      ),
    ),
  );
  const group = build("section", "providers", el("h3", "", "智能体用量"));
  for (const p of [...(data.providers || [])].sort(
    (a, b) => b.selectedTokens - a.selectedTokens,
  )) {
    const meter = el("progress");
    meter.max = Math.max(1, n);
    meter.value = p.selectedTokens;
    group.append(
      build(
        "div",
        "usageRow",
        mark(p.id),
        el("span", "", p.name || agent(p.id)),
        meter,
        el("b", "", exact(p.selectedTokens)),
        el(
          "small",
          "",
          n ? ((p.selectedTokens * 100) / n).toFixed(1) + "%" : "—",
        ),
      ),
    );
  }
  if (!data.providers?.length) group.append(el("p", "", "本时段暂无用量"));
  box.append(group);
  return box;
}
