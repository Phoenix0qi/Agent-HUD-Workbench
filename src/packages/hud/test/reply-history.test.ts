import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  IslandEvent,
  Session,
  SessionsResponse,
} from "@agent-hud/protocol";
import { buildDispatch } from "../src/panel/dispatch.ts";
import { createHistory } from "../src/panel/reply-history.ts";
import { createReminders } from "../src/panel/task-reminders.ts";
import { sessionKey } from "../src/panel/session-pins.ts";

const base = Date.parse("2026-12-14T12:00:00Z");
const day = 86_400_000;
const chat = {
  source: "codex",
  id: "same",
  state: "idle",
  title: "PRIVATE",
  cwd: "PRIVATE",
} as Session;
const other = { ...chat, source: "deepseek" };
const event = (at: number, session = chat): IslandEvent => ({
  source: session.source,
  sessionId: session.id,
  kind: "completion",
  id: "reply",
  at: new Date(at).toISOString(),
  title: "PRIVATE",
  message: "PRIVATE",
});
const key = (session = chat) =>
  "agenthud.workbench.receipt." + sessionKey(session);
function storage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    key: (i) => [...entries.keys()][i] ?? null,
    getItem: (k) => entries.get(k) ?? null,
    setItem: (k, v) => entries.set(k, v),
    removeItem: (k) => entries.delete(k),
  };
}
test("mark any conversation for review, open, then mark again in the same tick", () => {
  const s = storage();
  const h = createHistory(s, () => base);
  h.setSeen(chat, true);
  h.setSeen({ ...chat, id: " " }, false);
  assert.equal(s.length, 0);
  h.setSeen(chat, false);
  const first = h.read()[0];
  assert.deepEqual(first, {
    source: chat.source,
    id: chat.id,
    seen: false,
    at: 0,
    markedAt: base,
  });
  h.setSeen(chat, true, first);
  assert.equal(h.read()[0].seen, true);
  h.mark(h.read()[0]);
  h.setSeen(chat, true, first);
  assert.equal(h.read()[0].seen, false);
  h.setSeen(other, false);
  h.setSeen(
    other,
    true,
    h.read().find((r) => r.source === other.source),
  );
  assert.equal(s.length, 2);
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)!;
    assert.doesNotMatch(k + s.getItem(k), /PRIVATE/);
  }
  const fresh = createHistory(s, () => base + 90 * day);
  assert.equal(fresh.read().length, 1);
  assert.equal(fresh.read()[0].source, chat.source);
  fresh.setSeen(chat, true, fresh.read()[0]);
  assert.equal(createHistory(s, () => base + 91 * day).read().length, 0);
});
test("manual review and reading preserve an older completion, a new completion resets both", () => {
  let time = base;
  const h = createHistory(storage(), () => time);
  h.collect([event(base)]);
  const initial = h.read()[0];
  time += 25 * day;
  h.collect([]);
  assert.equal(h.read()[0], initial);
  h.setSeen(chat, true, initial);
  h.setSeen(chat, false, h.read()[0]);
  time += 31 * day;
  h.collect([]);
  assert.equal(h.read()[0].at, base);
  assert.equal(h.read()[0].seen, false);
  h.collect([event(time)]);
  assert.deepEqual(h.read()[0], {
    source: chat.source,
    id: chat.id,
    at: time,
    seen: false,
  });
  h.mark(h.read()[0]);
  h.collect([event(time)]);
  assert.equal(h.read()[0].seen, true);
  h.collect([event(++time)]);
  assert.equal(h.read()[0].seen, false);
  time += 30 * day;
  h.collect([]);
  assert.equal(h.read().length, 0);
});
test("late backlog cannot turn a manual read into a new unread", () => {
  const s = storage();
  const a = createHistory(s, () => base),
    b = createHistory(s, () => base);
  a.setSeen(chat, false);
  a.setSeen(chat, true);
  const prior = a.read();
  a.collect([event(base - 100)]);
  b.collect([event(base - 100)]);
  assert.equal(a.read(), prior);
  assert.deepEqual(b.read(), prior);
  b.collect([event(base + 100)]);
  assert.equal(b.read()[0].seen, false);
  assert.equal(b.read()[0].at, base + 100);
});
test("expiry of an old seen flag cannot erase another window's manual unread", () => {
  const s = storage();
  let time = base;
  const a = createHistory(s, () => time);
  a.collect([event(time)]);
  a.setSeen(chat, true);
  const b = createHistory(s, () => time);
  time += 1000;
  b.setSeen(chat, false);
  time += day;
  a.collect([]);
  assert.deepEqual(a.read(), []);
  a.sync(key());
  assert.deepEqual(a.read(), b.read());
  assert.equal(a.read()[0].seen, false);
});
test("other windows synchronize without duplicate notifications or stale acknowledgements", () => {
  const s = storage(),
    a = createHistory(s, () => base),
    b = createHistory(s, () => base);
  let updates = 0;
  const off = a.subscribe(() => updates++);
  b.collect([event(base - 100)]);
  a.sync(key());
  const old = a.read();
  a.sync(key());
  a.sync(null);
  assert.equal(updates, 1);
  assert.equal(a.read(), old);
  b.collect([event(base)]);
  a.setSeen(chat, true, old[0]);
  assert.equal(a.read()[0].at, base);
  assert.deepEqual(a.read(), b.read());
  a.setSeen(other, true, a.read()[0]);
  assert.equal(a.read()[0].seen, false);
  a.setSeen(chat, true, a.read()[0]);
  b.sync(key());
  assert.equal(b.read()[0].seen, true);
  b.setSeen(chat, false);
  a.sync(key());
  assert.equal(a.read()[0].seen, false);
  off();
  s.clear();
  a.sync(null);
  assert.equal(a.read().length, 0);
  assert.equal(updates, 4);
});
test("a manual flag does not cancel a pending or fired reminder, only a real completion does", () => {
  let time = base;
  const s = storage();
  const h = createHistory(s, () => time),
    alarms = createReminders(s, () => time);
  const groups = () =>
    buildDispatch(
      [{ revision: 1, items: [chat, other] } as SessionsResponse],
      [],
      [],
      h.read(),
      alarms.read().alarms,
    ).groups;
  h.collect([event(base - 100, other)]);
  h.mark(h.read()[0]);
  for (const row of [chat, other]) alarms.schedule(row, 10);
  time += 60_000;
  for (const row of [chat, other]) h.setSeen(row, false);
  assert.equal(groups().later.length, 2);
  time += 10 * 60_000;
  alarms.tick([], () => true);
  assert.equal(groups().due.length, 2);
  h.collect([event(time)]);
  assert.deepEqual(groups().due, [other]);
  assert.deepEqual(groups().review, [chat]);
});
test("legacy signed timestamps still open, old seen records do not revive on replay", () => {
  const s = storage();
  s.setItem(key(), String(base - 28 * day));
  s.setItem(key(other), String(-base));
  s.setItem(key({ ...chat, id: "bad" }), "[0,0]");
  let time = base;
  const h = createHistory(s, () => time);
  assert.equal(h.read().length, 2);
  assert.equal(h.read()[0].seen, true);
  time += day;
  h.collect([event(base, other)]);
  assert.equal(h.read().length, 1);
  assert.equal(h.read()[0].seen, false);
  time += day;
  h.collect([]);
  assert.deepEqual(h.read(), []);
});
test("reviewed and unread capacities are independent; manual markers share the unread limit", () => {
  let time = base;
  const s = storage(),
    h = createHistory(s, () => time);
  for (let i = 0; i < 125; i++) {
    const row = { ...chat, id: "seen" + i };
    h.collect([event(++time, row)]);
    h.setSeen(row, true);
  }
  assert.equal(h.read().length, 120);
  h.collect(
    Array.from({ length: 300 }, (_, i) =>
      event(time - i, { ...chat, id: "pending" + i }),
    ),
  );
  time++;
  h.setSeen(chat, false);
  assert.equal(h.read().filter((r) => !r.seen).length, 300);
  assert.equal(h.read()[0].id, chat.id);
  assert.equal(s.length, 420);
  assert.deepEqual(createHistory(s, () => time).read(), h.read());
});

test("a menu keeps its original revision, including a missing first receipt", () => {
  const store = storage();
  const h = createHistory(store, () => base);
  h.setSeen(chat, false, null);
  const first = h.read()[0];
  h.setSeen(chat, true, first);
  const newer = h.read()[0];
  h.setSeen(chat, false, null);
  assert.deepEqual(h.read()[0], newer);
  const equivalent = { ...newer };
  h.setSeen(chat, false, equivalent);
  const manual = h.read()[0];
  assert.equal(manual.seen, false);
  h.setSeen(chat, true, first);
  assert.deepEqual(h.read()[0], manual);
});
