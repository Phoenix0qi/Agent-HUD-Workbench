import {
  $,
  el,
  btn,
  build,
  icons,
  select,
  agent,
  mark,
  fmt,
  exact,
  time,
  badge,
  state,
  key,
  textBlock,
  renderRoute,
  usage,
} from "./view.js";
import { sessionTree } from "./tree.js";
import { filePreview } from "./preview.js";
icons();
const storage = "hud.console";
const fragment = location.hash.slice(1);
history.replaceState(null, "", "/");
let token = sessionStorage.getItem(storage) || "",
  auth = null,
  tab = "chat",
  days = 7,
  flag = "",
  rows = [],
  scope = {},
  targets = {},
  routes = {},
  chosen = null,
  transcript = [],
  before = null,
  pending = false,
  loaded = false,
  detailSeq = 0,
  listSeq = 0,
  statsSeq = 0,
  dialogMode = "",
  timer = 0;
let failedReads = new Map(),
  drafts = new Map(),
  notices = new Map(),
  sending = new Set(),
  formDrafts = new Map();
const visible = () => $("app").hidden === false;
const targetFor = (item) => item?.ancestors?.length ? undefined : targets.sessions?.find((t) => key(t) === key(item));
const toSession = (v) => ({
  kind: "session",
  sessionId: v.id,
  client: v.client ?? v.source,
});
const label = (item) => item.title || item.id || item.sessionId;
const cap = (n) => (n ? String(n).slice(0, 65) : "未命名");
const room = $("history");
let handoffs, review;
const tree = sessionTree(api, openChat, ()=>chosen, label);
const preview = filePreview(api, ()=>auth, ()=>chosen);
const local = () =>
  auth?.remote === false &&
  auth.writable &&
  location.protocol === "http:" &&
  location.hostname === "127.0.0.1";
const chooseTheme = (t) => {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("desk-theme", t);
};
chooseTheme(
  localStorage.getItem("desk-theme") ||
    (matchMedia("(prefers-color-scheme:light)").matches ? "light" : "dark"),
);
$("theme").onclick = () =>
  chooseTheme(
    document.documentElement.dataset.theme === "dark" ? "light" : "dark",
  );
function lock(message) {
  tree.reset();
  preview.clear();
  listSeq++;detailSeq++;
  chosen=null;transcript=[];rows=[];scope={};targets={};routes={};
  room.replaceChildren();$("list").replaceChildren();$("draft").value="";
  drafts.clear(); formDrafts.clear(); notices.clear();
  handoffs?.clear();
  handoffs = review = null;
  $("planRelay").hidden = true;
  if (["plan", "review"].includes(dialogMode)) $("words").value = "";
  formDrafts.delete("plan");
  token = "";
  auth = null;
  sessionStorage.removeItem(storage);
  $("app").hidden = true;
  $("login").hidden = false;
  $("dialog").close();
  $("hello").textContent =
    location.protocol === "https:"
      ? "请先与电脑上「浏览器访问」显示的证书指纹核对，再输入配对码。"
      : "请从电脑上的 Agent HUD 浮窗重新打开。";
  $("pair").hidden = location.protocol !== "https:";
  $("authError").textContent = message;
  clearInterval(timer);
}
let reads = new AbortController();
async function api(path, data = {}) {
  if (!token && path !== "pair") throw Error("连接已结束");
  let r;
  const changing = path === "send" || path === "relay";
  try {
    r = await fetch("/" + path, {
      method: "POST",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal:
        changing || path === "logout" || path === "pair"
          ? AbortSignal.timeout(65000)
          : AbortSignal.any([reads.signal, AbortSignal.timeout(22000)]),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
    });
  } catch {
    throw Error(
      changing
        ? "未收到回执，先查看对话，避免重复发送。"
        : "连接中断，请确认电脑端仍在运行或重新打开控制台。",
    );
  }
  if (path === "pair" && !r.ok)
    throw Error(
      r.status === 410
        ? "配对码已失效，请在电脑上重新生成。"
        : "配对码不正确，请核对后重试。",
    );
  if (r.status === 401) {
    lock("连接已失效。");
    throw Error("连接已失效");
  }
  if (!r.ok)
    throw Error(
      r.status === 403
        ? "当前连接没有此操作权限。"
        : "本次请求未完成，请稍后重试。",
    );
  const v = await r.json();
  if (v.error) throw Error(v.error);
  return v;
}
function warn(area, error) {
  if (error) failedReads.set(area, error.message);
  else failedReads.delete(area);
  $("error").textContent = [...new Set(failedReads.values())].join(" · ");
  $("error").hidden = !failedReads.size;
}
const busy = new Set();
async function update(area, work) {
  if (busy.has(area)) return;
  busy.add(area);
  try {
    await work();
    warn(area);
  } catch (e) {
    warn(area, e);
  } finally {
    busy.delete(area);
  }
}
function info() {
  if (!auth) return;
  $("status").textContent =
    (auth.remote ? "局域网" : "本机") +
    (auth.writable ? " · 可发送" : " · 只读");
  $("status").title = "连接剩余 " + Math.ceil(auth.seconds / 60) + " 分钟";
  $("status").classList.toggle("stale", failedReads.size > 0);
  for (const id of ["new", "relay", "startRelay"])
    $(id).hidden = !auth.writable;
  $("new").disabled = !targets.starts?.length;
  $("new").title = $("new").disabled ? "暂无支持新建的客户端" : "新建会话";
  $("startRelay").disabled = !routes.enabled;
  $("planRelay").disabled = !routes.enabled;
  $("relay").disabled = !routes.enabled || !targetFor(chosen);
  $("relay").title = !routes.enabled
    ? "请先在电脑端启用智能体互发消息"
    : !targetFor(chosen)
      ? "此会话当前没有转交通道"
      : "选择另一条会话";
  composeState();
}
function showTab(next) {
  tab = next;
  for (const n of ["chat", "log", "stats"]) $(n).hidden = n !== tab;
  document
    .querySelectorAll("nav button")
    .forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === tab));
  if (tab === "stats") showUsage();
  if (tab === "log") {
    traffic();
    handoffs?.poll();
  }
  if (tab === "chat") refreshChat();
}
document
  .querySelectorAll("[data-tab]")
  .forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
function listUI() {
  const counts = scope.stateCounts || {};
  $("count").textContent = scope.total ?? "";
  for (const b of $("states").children) {
    b.setAttribute("aria-pressed", String((b.dataset.state || "") === flag));
    const text = { "": "全部", running: "运行中", waiting: "待处理" }[
      b.dataset.state
    ];
    b.textContent =
      text +
      (b.dataset.state && counts[b.dataset.state] != null
        ? " " + counts[b.dataset.state]
        : "");
  }
  const panel = $("list"),
    frag = document.createDocumentFragment();
  let day = "";
  for (const item of rows) {
    const updated = item.lastMessageAt || item.updatedAt;
    const stamp = updated
      ? new Date(updated).toLocaleDateString("zh-CN", {
          month: "long",
          day: "numeric",
        })
      : "更早";
    if (stamp !== day) {
      day = stamp;
      frag.append(el("h4", "date", stamp));
    }
    const b = btn("", () => openChat(item), "item");
    b.setAttribute(
      "aria-current",
      key(item) === key(chosen) ? "true" : "false",
    );
    b.title = [label(item), item.titleHint, agent(item.source), item.project]
      .filter(Boolean)
      .join("\n");
    const title = el("strong", "cut", label(item));
    const stampNode = el("time", "", time(updated).slice(-5));
    const project =
      scope.projectLabels?.[item.project] ||
      item.project?.split(/[\\/]/).pop() ||
      "未分组";
    const meta = build(
      "div",
      "line",
      el("span", "cut", item.titleHint || project),
      drafts.get(key(item)) ? el("small", "ink", "草稿") : badge(item.state),
    );
    b.append(
      mark(item.source),
      build("div", "rowText", build("div", "line", title, stampNode), meta),
    );
    frag.append(b);
    tree.add(frag,item);
  }
  tree.finish();
  if (!rows.length)
    frag.append(
      build(
        "div",
        "empty",
        el("p", "", "未找到匹配会话"),
        btn("清除筛选", reset, "outline"),
      ),
    );
  if (scope.nextOffset != null)
    frag.append(btn("再加载 90 条", () => loadList(true), "more"));
  panel.replaceChildren(frag);
  $("scopeText").textContent = $("query").value.trim()
    ? "搜索全部历史"
    : $("scope").value === "month"
      ? "近 30 天 · 最近消息优先"
      : "全部历史 · 最近消息优先";
}
function facets(n, values, caption, format) {
  const active = n.value;
  if (active && !values.includes(active)) values.push(active);
  const pairs = [["", caption], ...values.map((v) => [v, format(v)])];
  const hash = JSON.stringify(pairs);
  if (n.dataset.options !== hash) {
    select(n, pairs, active);
    n.dataset.options = hash;
  }
}
async function loadList(more = false, quiet = false) {
  if (
    quiet &&
    (busy.has("list") ||
      $("list").scrollTop > 120 ||
      (scope.nextOffset != null && rows.length > 90))
  )
    return;
  const seq = ++listSeq;
  const q = $("query").value.trim();
  $("scope").disabled = !!q;
  if (q) $("scope").value = "all";
  const filters = {
    source: $("agent").value,
    project: $("project").value,
    unassigned: $("project").value === ":none:",
    search: q,
    state: flag,
    all: $("scope").value === "all",
    offset: more ? scope.nextOffset : 0,
  };
  busy.add("list");
  try {
    const data = await api("sessions", filters);
    if (seq !== listSeq) return;
    if (quiet && JSON.stringify(data) === JSON.stringify(scope)) {
      warn("list");
      return;
    }
    rows = more
      ? [...new Map([...rows, ...data.items].map((v) => [key(v), v])).values()]
      : data.items;
    scope = data;
    facets($("agent"), [...(data.sources || [])], "全部智能体", agent);
    facets(
      $("project"),
      (data.projects || []).map((v) => v ?? ":none:"),
      "全部项目",
      (v) =>
        v === ":none:"
          ? "未分组"
          : data.projectLabels?.[v] || v.split(/[\\/]/).pop(),
    );
    const item = rows.find((v) => key(v) === key(chosen));
    if (item) chosen = item;
    listUI();
    if (!more && !quiet) $("list").scrollTop = 0;
    if (!chosen && rows.length) openChat(rows[0], false);
    else heading();
    warn("list");
  } catch (e) {
    if (seq === listSeq) warn("list", e);
  } finally {
    if (seq === listSeq) busy.delete("list");
  }
}
let debounce,
  preferred = "month";
$("query").oninput = () => {
  clearTimeout(debounce);
  ++listSeq;
  if (!$("query").value.trim()) $("scope").value = preferred;
  debounce = setTimeout(() => loadList(), 170);
};
for (const id of ["agent", "project", "scope"])
  $(id).onchange = () => {
    if (id === "scope") preferred = $("scope").value;
    loadList();
  };
for (const b of $("states").children)
  b.onclick = () => {
    flag = b.dataset.state;
    loadList();
  };
function reset() {
  clearTimeout(debounce);
  for (const id of ["agent", "project", "query"]) $(id).value = "";
  $("scope").value = preferred = "month";
  flag = "";
  loadList();
}
$("clear").onclick = reset;
function openChat(row, enter = true) {
  if (!row) return;
  if (enter) $("chat").classList.add("entered");
  if (key(chosen) === key(row)) {
    heading();
    return;
  }
  preview.clear();
  chosen = row;
  transcript = [];
  pending = false;
  loaded = false;
  before = null;
  tailCursor = null;
  warn("history");
  $("draft").value = drafts.get(key(chosen)) || "";
  $("jump").hidden = true;
  room.replaceChildren(el("p", "empty", "正在读取消息…"));
  heading();
  listUI();
  readHistory();
}
function heading() {
  const title = $("title"),
    detail = $("detail");
  title.replaceChildren();
  detail.replaceChildren();
  if (!chosen) {
    title.textContent = "选择一条会话";
    room.replaceChildren(el("p", "empty", "从左侧选择会话，或新建一条。"));
    info();
    return;
  }
  const name = el("h2", "cut", label(chosen));
  name.title = label(chosen);
  title.append(
    name,
    build(
      "div",
      "line",
      badge(chosen.state),
      el(
        "small",
        "cut",
        [
          agent(chosen.source),
          chosen.modelName || chosen.model,
          scope.projectLabels?.[chosen.project] || chosen.project,
        ]
          .filter(Boolean)
          .join("  ·  "),
      ),
    ),
  );
  tree.back(chosen);
  detail.append(el("h3", "", "当前会话"));
  for (const [k, v] of [
    ["智能体", agent(chosen.source)],
    ["模型", chosen.modelName || chosen.model],
    ["累计 Token", exact(chosen.tokens)],
    ["最近消息", time(chosen.lastMessageAt || chosen.updatedAt, true)],
  ]) {
    const value = el("span", "cut", v || "—");
    value.title = value.textContent;
    detail.append(build("div", "line", el("small", "", k), value));
  }
  info();
}
$("back").onclick = () => {preview.close();$("chat").classList.remove("entered");};
$("toggleRail").onclick = () => { if(preview.visible()) preview.close(); else $("chat").classList.toggle("compact"); };
const down = () => {
  room.scrollTop = room.scrollHeight;
  $("jump").hidden = true;
};
$("jump").onclick = down;
room.onscroll = () => {
  $("jump").hidden =
    room.scrollHeight - room.scrollTop - room.clientHeight < 96;
};
function display(older = false) {
  const distance = room.scrollHeight - room.scrollTop;
  const follow = !older && (!loaded || distance - room.clientHeight < 75);
  const frag = document.createDocumentFragment();
  if (before != null)
    frag.append(btn("加载更早的消息", () => readHistory(true), "more"));
  if (!transcript.length)
    frag.append(
      el(
        "p",
        "empty",
        pending
          ? "正在同步历史消息…"
          : before != null
            ? "当前页只有工具记录，可加载更早的消息。"
            : "还没有可显示的对话。",
      ),
    );
  for (const msg of transcript) {
    const head = build(
      "div",
      "byline",
      el("b", "", msg.isPrompt ? "你" : agent(chosen.source)),
      el("time", "", time(msg.timestamp, true)),
    );
    const node = build(
      "article",
      msg.isPrompt ? "mine" : "",
      head,
      textBlock(preview.caption(msg), !msg.isPrompt),
    );
    if (!msg.isPrompt) preview.links(node,msg);
    if (auth.writable && !msg.isPrompt && !chosen.ancestors?.length)
      head.append(btn("转交", () => showForm("relay", msg.text), "forward"));
    frag.append(node);
  }
  room.replaceChildren(frag);
  if (follow) down();
  else if (older) room.scrollTop = room.scrollHeight - distance;
  loaded = true;
}
let reading = 0,
  tailCursor = null;
// A 2 MiB history window can contain just tool results. Keep the newest
// cursor while seeking backward. Yield to the UI between bounded batches.
async function historyPage(row, end, seq) {
  const get = (before) =>
    api("history", { id: row.id, source: row.source, before });
  let page = await get(end);
  for (let n = 0; n < 6; n++) {
    if (seq !== detailSeq || !auth) return;
    if (page.messages?.length || page.messagesPending) break;
    if (page.messageNotice) throw Error(page.messageNotice);
    const at = page.previousMessageCursor;
    if (!(at > 0)) break;
    if (end != null && at >= end) throw Error("历史记录位置未更新，请重新读取。");
    if (end == null && transcript.length && tailCursor != null && at <= tailCursor) break;
    const previous = await get(at);
    if (previous.previousMessageCursor != null && previous.previousMessageCursor >= at)
      throw Error("历史记录位置未更新，请重新读取。");
    end = at;
    page = {...previous, nextMessageCursor: page.nextMessageCursor};
  }
  if (page.messageNotice && !page.messages?.length) throw Error(page.messageNotice);
  return page;
}
async function readHistory(older = false, automatic = false) {
  if (!chosen || (automatic && reading)) return;
  const seq = ++detailSeq;
  reading = seq;
  try {
    const d = await historyPage(chosen, older ? before : undefined, seq);
    if (seq !== detailSeq || !d || !auth) return;
    const incoming = d.messages || [];
    const hadMessages = !!transcript.length;
    if (d.messagesPending && !incoming.length && loaded && transcript.length) {
      pending = true;
      return;
    }
    // A new tail with no overlap must not silently skip the gap. Keep
    // paging from the new cursor instead of gluing two disjoint logs.
    const resetTail =
      !older &&
      tailCursor != null &&
      (d.nextMessageCursor < tailCursor ||
        (d.previousMessageCursor > tailCursor && incoming.length));
    if (!older && d.nextMessageCursor != null) tailCursor = d.nextMessageCursor;
    const more = older
      ? [...incoming, ...transcript]
      : resetTail
        ? incoming
        : [...transcript, ...incoming];
    const combined = [
      ...new Map(
        more.map((m) => [m.id || JSON.stringify([m.timestamp, m.text]), m]),
      ).values(),
    ];
    const changed =
      !loaded ||
      (!hadMessages && before !== (d.previousMessageCursor ?? null)) ||
      pending !== !!d.messagesPending ||
      JSON.stringify(combined) !== JSON.stringify(transcript);
    if (!loaded || older || !transcript.length || resetTail)
      before = d.previousMessageCursor ?? null;
    transcript = combined;
    pending = !!d.messagesPending;
    if (changed || older) display(older && hadMessages);
    warn("history", d.messageNotice ? Error(d.messageNotice) : undefined);
    if (!transcript.length && before > 0 && !pending) {
      setTimeout(() => {
        if (seq === detailSeq && visible() && tab === "chat" && !document.hidden)
          readHistory(true, true);
      }, 320);
    }
  } catch (e) {
    if (seq === detailSeq) {
      warn("history", e);
      if (!transcript.length) {
        loaded = false;
        room.replaceChildren(btn("重新读取", () => readHistory(older), "more"));
      }
    }
  } finally {
    if (reading === seq) reading = 0;
  }
}
function composeState() {
  if (!auth) return;
  const t = targetFor(chosen),
    k = key(chosen);
  const denied = chosen?.ancestors?.length ? "子会话只读，返回上级会话后可继续对话" : !auth.writable
    ? "本次连接为只读"
    : !chosen
      ? "请选择会话"
      : !t
        ? "客户端没有提供此会话的发送入口"
        : t.reachable === false
          ? t.reason || "客户端暂时不可达"
          : "";
  $("draft").disabled = !!denied;
  $("draft").placeholder = denied || "输入消息，Enter 换行…";
  $("send").disabled = !!denied || sending.has(k) || !$("draft").value.trim();
  $("dest").textContent = !auth.writable
    ? "如需回复，请在电脑端重新开启可发送访问"
    : chosen
      ? agent(chosen.source) + "  /  " + cap(label(chosen))
      : "";
  $("dest").title = $("dest").textContent;
  $("result").textContent = notices.get(k) || (!denied && t?.reason) || "";
  $("shortcut").hidden = !!denied;
}
$("draft").oninput = () => {
  if (chosen) {
    const had = !!drafts.get(key(chosen));
    drafts.set(key(chosen), $("draft").value);
    notices.delete(key(chosen));
    if (had !== !!$("draft").value) listUI();
  }
  composeState();
};
// Never replace list nodes on blur. Pointerdown on a row moves focus
// before its click, and replacing it here loses the user's first click.

const outcome = (v) => [state(v.state), v.reason].filter(Boolean).join(" · ");
const accepted = (v) =>
  ["queued", "taken", "started", "delivered", "steered"].includes(v.state);
$("send").onclick = async () => {
  if (!chosen || chosen.ancestors?.length || $("send").disabled) return;
  const item = chosen,
    k = key(item),
    text = $("draft").value;
  sending.add(k);
  notices.set(k, "正在发送…");
  composeState();
  try {
    const v = await api("send", {
      target: toSession(item),
      text,
      requestId: crypto.randomUUID(),
    });
    notices.set(k, outcome(v));
    if (accepted(v) && drafts.get(k) === text) {
      drafts.delete(k);
      if (key(chosen) === k) $("draft").value = "";
    }
    if (key(chosen) === k) setTimeout(() => readHistory(false, true), 900);
  } catch (e) {
    notices.set(k, e.message);
  } finally {
    sending.delete(k);
    composeState();
    listUI();
  }
};
$("draft").onkeydown = (e) => {
  if (!e.isComposing && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $("send").click();
  }
};

function showTargets() {
  return update("targets", async () => {
    targets = await api("targets");
    info();
  });
}
async function showForm(mode, quote = "", job = null) {
  if (!auth?.writable || $("dialog").open) return;
  const plan = mode === "plan";
  if ((plan || job) && (!local() || !handoffs)) return;
  review = job;
  const active = chosen;
  dialogMode = mode;
  $("dialogResult").textContent = "";
  $("confirm").disabled = false;
  const create = mode === "new";
  const wrap = $("fields");
  wrap.replaceChildren();
  function field(id, name, entries, pick) {
    const n = el("select");
    n.id = id;
    select(n, entries, pick);
    wrap.append(build("label", "", name, n));
    return n;
  }
  $("dialogTitle").textContent = create ? "新建会话" : "转交给另一条会话";
  $("confirm").textContent = create ? "创建并发送" : "确认转交";
  $("words").required = !plan;
  $("wordsLabel").textContent = plan
    ? "交给接收方的任务（可选）"
    : job
      ? "接力草稿 · 发送前可编辑"
      : "消息";
  $("askWrap").hidden = create;
  $("note").textContent = create
    ? "使用电脑端客户端的默认模型及权限。"
    : "仅发送框内文字，并注明由你转交。回信由接收端通过 MCP 发起。";
  if (create) {
    const starts = targets.starts || [];
    const client = field(
      "client",
      "智能体",
      starts.map((s) => [s.client, agent(s.client)]),
      active?.source,
    );
    const folder = field("folder", "工作目录", []);
    client.onchange = () => {
      const s = starts.find((v) => v.client === client.value);
      select(
        folder,
        [
          ...(s?.withoutFolder ? [["", "独立任务目录"]] : []),
          ...(s?.folders || []).map((v) => [v, v]),
        ],
        targetFor(active)?.startFolder,
      );
      $("confirm").disabled = !s || folder.disabled;
      if (!s) $("dialogResult").textContent = "没有可新建的客户端";
    };
    client.onchange();
  } else {
    const possible = targets.sessions || [];
    const choice = (v) => [
      key(v),
      agent(v.client) +
        " · " +
        (plan || job ? v.id.slice(-6) + " · " : "") +
        cap(label(v)) +
        (v.folder
          ? " · " + v.folder
          : plan || job
            ? ""
            : " · " + v.id.slice(-6)),
    ];
    const from = field(
      "from",
      "来源会话",
      possible.map(choice),
      key(job?.from ?? active),
    );
    const filter = el("input");
    filter.type = "search";
    filter.placeholder = "按标题、智能体或目录筛选目标";
    filter.setAttribute("aria-label", "筛选目标");
    wrap.append(filter);
    const to = field("to", "接收会话", []);
    const change = () => {
      const q = filter.value.trim().toLowerCase();
      const opts = possible
        .filter((v) => v.reachable !== false && key(v) !== from.value)
        .map(choice)
        .filter((v) => v[1].toLowerCase().includes(q));
      select(
        to,
        [
          ["", opts.length ? "请选择接收会话" : "未找到可用的接收会话"],
          ...opts,
        ],
        to.value,
      );
      $("confirm").disabled = !routes.enabled || !to.value || !from.value;
      $("dialogResult").textContent = !routes.enabled
        ? "请先打开电脑设置中的智能体互发消息。"
        : "";
    };
    from.onchange = () => {
      to.value = "";
      change();
    };
    filter.oninput = change;
    to.onchange = change;
    change();
    $("ask").disabled = !!routes.requiresReply;
    $("ask").checked = !job || !!routes.requiresReply || job.reply;
    if (plan) {
      $("dialogTitle").textContent = "新建接力";
      $("confirm").textContent = "等待新回复";
      $("note").textContent =
        "来源会话的下一条回复会填入草稿。你确认后才会转交。重新加载或关闭页面将清空接力。";
    } else if (job) {
      $("dialogTitle").textContent = "核对接力";
      $("confirm").textContent = "确认发送";
      $("note").textContent =
        agent(job.from.client) +
        " · " +
        time(job.received, true) +
        "。关闭可保留修改，确认后发送框内文字。";
      from.value = key(job.from);
      to.value = key(job.to);
      filter.hidden = true;
      from.disabled = to.disabled = true;
      if (!from.value || !to.value || !routes.enabled) {
        $("confirm").disabled = true;
        $("dialogResult").textContent = "会话或转交通道暂不可用，请稍后重试。";
      } else $("confirm").disabled = false;
    }
  }
  $("words").value = job ? job.text : quote || formDrafts.get(mode) || "";
  $("dialog").showModal();
  if (create || job) $("words").focus();
  else $("to").focus();
}
function cancel() {
  if ($("dialog").dataset.pending === "yes") return;
  if (review) {
    handoffs.edit(review, $("words").value, $("ask").checked);
    review = null;
    $("words").value = "";
  } else formDrafts.set(dialogMode, $("words").value);
  $("dialog").close();
}
$("dialog").oncancel = (e) => {
  e.preventDefault();
  cancel();
};
$("cancel").onclick = cancel;
$("action").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("words").value,
    plan = dialogMode === "plan",
    task = review,
    create = dialogMode === "new";
  if (
    (!plan && !text.trim()) ||
    $("confirm").disabled ||
    $("dialog").dataset.pending === "yes"
  )
    return;
  if (
    (plan || dialogMode === "review") &&
    (!local() || !handoffs || (!plan && !task))
  )
    return;
  const entry = (id) => targets.sessions?.find((v) => key(v) === $(id).value);
  if (!create && (!entry("from") || !entry("to"))) {
    $("dialogResult").textContent = "会话已变化，请关闭后重选。";
    return;
  }
  if (
    (plan || task) &&
    (!routes.enabled ||
      entry("to").reachable === false ||
      (task &&
        (key(task.from) !== $("from").value || key(task.to) !== $("to").value)))
  ) {
    $("dialogResult").textContent =
      "来源、目标或通道已变化，请关闭后重新核对。";
    return;
  }
  if (task && text.length > $("words").maxLength) {
    $("dialogResult").textContent = "请将草稿精简到 32000 字符以内。";
    return;
  }
  const target = create
    ? { kind: "new", client: $("client").value, folder: $("folder").value }
    : toSession(entry("to"));
  const extra = create
    ? {}
    : { from: toSession(entry("from")), reply: $("ask").checked };
  $("dialog").dataset.pending = "yes";
  const controls = [...$("action").elements].filter((n) => !n.disabled);
  controls.forEach((n) => (n.disabled = true));
  $("dialogResult").textContent = plan ? "正在读取来源会话…" : "正在提交…";
  try {
    if (plan) {
      await handoffs.add(entry("from"), entry("to"), text, extra.reply);
      formDrafts.delete(dialogMode);
      $("words").value = "";
      $("dialog").close();
      showTab("log");
      return;
    }
    const v = await api(create ? "send" : "relay", {
      text,
      target,
      ...extra,
      requestId: crypto.randomUUID(),
    });
    if (
      task &&
      !accepted(v) &&
      !["failed", "refused", "expired"].includes(v.state)
    )
      throw Error(outcome(v));
    if (!accepted(v)) {
      $("dialogResult").textContent = outcome(v);
      return;
    }
    if (task) {
      handoffs?.remove(task);
      review = null;
      $("words").value = "";
    }
    formDrafts.delete(dialogMode);
    $("dialog").close();
    showTargets();
    traffic();
    if (create && v.sessionId) {
      const item = {
        id: v.sessionId,
        source: target.client,
        title: cap(text),
        state: "running",
      };
      notices.set(key(item), outcome(v));
      openChat(item);
      showTab("chat");
      reset();
    } else if (create) {
      warn("new", Error("已启动，等待客户端返回会话。"));
      setTimeout(() => {
        warn("new");
        loadList();
      }, 4500);
    } else showTab("log");
  } catch (err) {
    if (task) {
      handoffs?.uncertain(task, text, err.message);
      $("dialog").close();
      $("words").value = "";
      review = null;
      if (local()) showTab("log");
    } else $("dialogResult").textContent = err.message;
  } finally {
    $("dialog").dataset.pending = "";
    controls.forEach((n) => (n.disabled = false));
  }
};
$("new").onclick = () => showForm("new");
$("planRelay").onclick = () => showForm("plan");
$("relay").onclick = $("startRelay").onclick = () => showForm("relay");
function traffic() {
  return update("traffic", async () => {
    routes = await api("traffic");
    info();
    const open = (v) => {
      const item = rows.find((row) => key(row) === key(v)) || {
        id: v.sessionId,
        source: v.client,
        title: v.title || v.sessionId,
      };
      openChat(item);
      showTab("chat");
    };
    $("routeStatus").textContent = routes.enabled
      ? "智能体互发已开启 · 最近 100 条路由与投递状态"
      : "请在电脑端「设置 → 智能体」启用智能体互发消息。";
    const replies = local()
      ? new Map((routes.messages || []).map((m) => [m.id, m]))
      : null;
    for (const [id, mini] of [
      ["traces", true],
      ["transfers", false],
    ]) {
      const dest = $(id);
      const messages = routes.messages?.slice(0, mini ? 3 : 100) || [];
      dest.replaceChildren(
        ...messages.map((m) => renderRoute(m, open, mini, replies)),
      );
      if (!messages.length) dest.append(el("p", "empty", "暂无协作记录"));
    }
  });
}
function showUsage(mini = false) {
  const seq = mini ? 0 : ++statsSeq;
  const span = mini ? 1 : days;
  for (const b of $("days").children)
    b.setAttribute("aria-pressed", +b.dataset.days === days);
  const section = mini ? "mini" : "report";
  if (!$(section).childElementCount) $(section).textContent = "读取用量…";
  return update(section + span, async () => {
    const v = await api("stats", {
      days: span,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (mini || seq === statsSeq || span === days) {
      $(section).replaceChildren(usage(v, span, mini));
      for (const day of [1, 7, 30]) warn(section + day);
    }
  });
}
for (const b of $("days").children)
  b.onclick = () => {
    days = +b.dataset.days;
    showUsage();
  };
function refreshChat() {
  if (!visible()) return;
  if (chosen) readHistory(false, true);
  tree.refresh();
  loadList(false, true);
}
function refresh() {
  if (!visible()) return;
  handoffs?.poll();
  update("status", async () => {
    auth = await api("status");
    info();
  });
  showTargets();
  traffic();
  if (tab === "chat") {
    refreshChat();
    showUsage(true);
  }
  if (tab === "stats") showUsage();
}
async function login(code) {
  try {
    if (code) {
      token = (await api("pair", { code })).key;
      sessionStorage.setItem(storage, token);
    }
    if (!token) {
      lock("");
      return;
    }
    auth = await api("status");
    $("login").hidden = true;
    $("app").hidden = false;
    if (local()) {
      try {
        const { createHandoffs } = await import("./handoff.js");
        handoffs = createHandoffs({
          api,
          enabled: () => local() && routes.enabled,
          check: (task) => showForm("review", "", task),
          visit: (item) => {
            openChat({ ...item, source: item.client });
            showTab("chat");
          },
        });
        $("planRelay").hidden = false;
      } catch {
        warn("handoffs", Error("接力面板加载失败，请重新打开控制台。"));
      }
    }
    info();
    refresh();
    let tick = 0;
    clearInterval(timer);
    timer = setInterval(() => {
      if (document.hidden || !visible()) return;
      ++tick;
      if (tick % 10 === 0) refresh();
      else if (tick % 2 === 0) {
        handoffs?.poll();
        if (tab === "chat") refreshChat();
        if (tab === "log" || tick % 4 === 0) traffic();
        if (tick % 4 === 0) showTargets();
      } else if (
        tab === "chat" &&
        (pending || chosen?.state === "running" || notices.has(key(chosen)))
      )
        readHistory(false, true);
    }, 2500);
  } catch (e) {
    lock(e.message);
  }
}
$("pair").onsubmit = (e) => {
  e.preventDefault();
  const code = $("code").value.replace(/[\s-]/g, "").toLowerCase();
  $("code").value = "";
  login(code);
};
$("refresh").onclick = () => {
  if (tab === "chat") loadList();
  refresh();
};
$("leave").onclick = async () => {
  clearInterval(timer);
  reads.abort();
  try {
    await api("logout");
  } catch {
  } finally {
    lock("已退出本页。");
    location.replace("/");
  }
};
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && visible()) refresh();
});
document.addEventListener("keydown", (e) => {
  if (
    !visible() ||
    $("dialog").open ||
    e.isComposing ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey
  )
    return;
  if (e.key === "/" && !e.target.matches("input,textarea,select")) {
    e.preventDefault();
    $("chat").classList.remove("entered");
    showTab("chat");
    $("query").focus();
  }
  if (
    e.key === "Enter" &&
    e.target === $("query") &&
    rows.length &&
    !busy.has("list")
  )
    openChat(rows[0]);
});
login(fragment);
