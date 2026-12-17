// A page-local dependency never owns a delivery channel. The existing transfer
// form is the only path to a write, after explicit review by the person.
import { $, agent, btn, build, el, key, mark, time } from "./view.js";

const identity = (m) => m.id || JSON.stringify([m.timestamp, m.text]);
const read = (data) => {
  if (data.messageNotice) throw Error(data.messageNotice);
  if (data.messagesPending || !Array.isArray(data.messages))
    throw Error("来源会话还在同步，请稍后再试。");
  return data.messages;
};

// Only accept a new assistant row beyond the tail seen when the plan was
// armed. A prompt, cursor advance (including tools), idle state, or a reload
// of the same messages is not a reply. If the tail slid past the anchor,
// require independent time evidence, and flag the gap for human review.
function nextReply(job, data, messages) {
  const after = job.anchor
    ? messages.findLastIndex((m) => identity(m) === job.anchor)
    : -1;
  const gap =
    (job.anchor && after < 0) ||
    (job.cursor != null &&
      data.nextMessageCursor != null &&
      data.nextMessageCursor < job.cursor) ||
    (job.cursor != null && data.previousMessageCursor > job.cursor);
  for (const m of messages.slice(after + 1)) {
    if (m.isPrompt || !m.text?.trim() || job.seen.has(identity(m))) continue;
    const at = m.timestamp ? +new Date(m.timestamp) : NaN;
    if (!job.anchor && at < job.since) continue;
    if (!gap || at >= job.since) return { m, gap };
  }
  if (gap) throw Error("记录已翻页，正在等带时间的新回复。");
}

export function createHandoffs({ api, enabled, check, visit }) {
  const tasks = new Set();
  let reading = false;
  const history = (from) =>
    api("history", { source: from.client, id: from.id });
  function endpoint(v) {
    const name = v.title || v.id;
    const b = btn("", () => visit(v), "endpoint");
    b.append(
      mark(v.client),
      build(
        "span",
        "cut",
        el("small", "", agent(v.client) + " · " + v.id.slice(-6)),
        el("strong", "cut", name),
      ),
    );
    b.title = agent(v.client) + " · " + name + "\n" + v.id;
    return b;
  }
  function render() {
    const ready = [...tasks].filter((job) => job.received && !job.error).length;
    $("handoffCount").hidden = !ready;
    $("handoffCount").textContent = ready || "";
    $("handoffs").hidden = tasks.size === 0;
    $("handoffStatus").textContent =
      ready + " 条待确认 · 共 " + tasks.size + " 条";
    $("jobs").replaceChildren(
      ...[...tasks].map((job) => {
        const status = job.error
          ? "待核对"
          : job.received
            ? "待确认"
            : "等待新回复";
        const item = build(
          "section",
          "handoff",
          build(
            "div",
            "handoffLine",
            endpoint(job.from),
            el("span", "", "→"),
            endpoint(job.to),
            build(
              "div",
              "handoffActions",
              el(
                "small",
                job.error ? "ink" : job.received ? "ready" : "",
                status,
              ),
              job.error
                ? btn("查看接收方", () => visit(job.to), "outline")
                : job.received
                  ? btn("核对草稿", () => check(job), "tint")
                  : el("time", "", time(job.since)),
              btn(job.error ? "移除" : "撤销", () => remove(job), "discard"),
            ),
          ),
        );
        if (job.notice || job.error)
          item.append(el("p", "reason", job.error || job.notice));
        if (job.text)
          item.append(
            el(
              "p",
              "cut",
              (job.received ? "草稿　" : "任务　") + job.text.slice(0, 240),
            ),
          );
        return item;
      }),
    );
  }
  function remove(job) {
    tasks.delete(job);
    render();
  }
  async function add(from, to, text, reply) {
    if (!enabled() || key(from) === key(to))
      throw Error("请选择两个可用会话。");
    if (
      [...tasks].some((j) => key(j.from) === key(from) && key(j.to) === key(to))
    )
      throw Error("相同的接力已在列表中，请先处理或撤销。");
    if (tasks.size >= 6) throw Error("最多同时保留 6 条接力，请先处理一条。");
    const data = await history(from);
    const rows = read(data);
    if (!enabled()) throw Error("协作连接已变化，请核对后重试。");
    const seen = new Set(rows.map(identity));
    tasks.add({
      from,
      to,
      text,
      reply,
      since: Date.now(),
      seen,
      anchor: rows.length ? identity(rows.at(-1)) : null,
      cursor: data.nextMessageCursor,
    });
    render();
  }
  async function poll() {
    if (reading || document.hidden || !enabled() || !tasks.size) return;
    reading = true;
    const sources = new Map();
    try {
      // Bound parallelism to one read, sharing a source within each pass.
      for (const job of [...tasks]) {
        if (!enabled() || document.hidden) return;
        if (job.received || !tasks.has(job)) continue;
        const before = job.notice;
        try {
          const id = key(job.from);
          if (!sources.has(id)) sources.set(id, history(job.from));
          const data = await sources.get(id);
          if (!enabled() || !tasks.has(job)) continue;
          const hit = nextReply(job, data, read(data));
          job.notice = "";
          if (hit) {
            job.received = hit.m.timestamp || Date.now();
            job.seen.clear();
            job.anchor = null;
            job.text = [job.text.trim(), hit.m.text]
              .filter(Boolean)
              .join("\n\n");
            if (hit.gap) job.notice = "来源历史已翻页，请在发送前核对回复。";
            if (job.text.length > 32000)
              job.notice = "草稿超过发送长度，请先精简。";
          }
        } catch (error) {
          job.notice = error.message + " 将自动复查。";
        }
        if (tasks.has(job) && (job.received || before !== job.notice)) render();
      }
    } finally {
      reading = false;
    }
  }
  return {
    add,
    remove,
    poll,
    edit(job, text, reply) {
      Object.assign(job, { text, reply });
      render();
    },
    uncertain(job, text, message) {
      job.error = "投递结果不明，请核对接收会话，避免重复发送。" + message;
      job.text = text;
      render();
    },
    clear() {
      tasks.clear();
      render();
    },
  };
}
