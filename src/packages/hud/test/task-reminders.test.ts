import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  IslandEvent,
  Session,
  SessionsResponse,
} from "@agent-hud/protocol";
import { createReminders } from "../src/panel/task-reminders.ts";
import { buildDispatch, nextTask } from "../src/panel/dispatch.ts";
const base = Date.parse("2026-12-14T12:00:00Z");
const min = 60_000;
function mock(id = "a", state: Session["state"] = "running", source = "codex") {
  return {
    source,
    id,
    state,
    title: "PRIVATE",
    cwd: "PRIVATE",
    updatedAt: new Date(base).toISOString(),
    tokens: 5,
  } as Session;
}
function store(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (n) => [...m.keys()][n] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}
const yes = () => true;
test("manual timers survive reload, late delivery and multiple screens without copies of content", () => {
  const s = store();
  let time = base;
  const a = createReminders(s, () => time);
  const x = mock("a", "idle");
  a.schedule(x, 10);
  const b = createReminders(s, () => time);
  for (let i = 0; i < s.length; i++)
    assert.doesNotMatch(s.key(i)! + s.getItem(s.key(i)!), /PRIVATE/);
  time += 9 * min;
  assert.equal(a.tick([], yes).length, 0);
  time += 31 * min;
  assert.equal(a.tick([], () => false).length, 0);
  assert.equal(b.tick([], yes).length, 1);
  assert.equal(a.tick([], yes).length, 0);
  assert.equal(a.read().alarms[0].fired, true);
  b.clear(b.read().alarms[0]);
  assert.equal(s.length, 0);
});
test("a cancellation or reschedule on another screen wins while a timer is asleep", () => {
  const s = store();
  let time = base;
  const a = createReminders(s, () => time);
  a.schedule(mock(), 10);
  const b = createReminders(s, () => time);
  time += min;
  b.schedule(mock(), 30);
  time += 11 * min;
  assert.equal(a.tick([], yes).length, 0);
  assert.equal(a.read().alarms[0].due, base + 31 * min);
  b.clear(b.read().alarms[0]);
  time += 20 * min;
  assert.equal(a.tick([], yes).length, 0);
  assert.equal(a.read().alarms.length, 0);
});
test("inactivity is measured from progress, suppresses duplicates and does not classify idle, waiting or unknown as running", () => {
  let time = base;
  const a = createReminders(store(), () => time);
  const rows = [
    mock(),
    mock("b", "idle"),
    mock("c", "waiting"),
    mock("d", "unverified"),
  ];
  assert.equal(a.read().quiet, 30);
  assert.deepEqual(a.tick(rows, yes), []);
  time += 20 * min;
  rows[0].tokens++;
  assert.deepEqual(a.tick(rows, yes), []);
  time += 20 * min;
  assert.deepEqual(a.tick(rows, yes), []);
  time += 10 * min;
  const first = a.tick(rows, yes);
  assert.equal(first.length, 1);
  assert.equal(first[0].id, "a");
  a.clear(first[0]);
  time += 40 * min;
  assert.deepEqual(a.tick(rows, yes), []);
  rows[0].updatedAt = new Date(time).toISOString();
  assert.deepEqual(a.tick(rows, yes), []);
  time += 31 * min;
  assert.equal(a.tick(rows, yes).length, 1);
  rows[0].state = "waiting";
  a.tick(rows, yes);
  assert.equal(a.read().alarms.length, 0);
});
test("only a new completion from the same agent cancels an older timer", () => {
  let time = base;
  const a = createReminders(store(), () => time);
  a.schedule(mock(), 10);
  const reply = {
    kind: "completion",
    at: new Date(base + 5 * min).toISOString(),
    source: "codex",
    sessionId: "a",
    id: "ok",
  } as IslandEvent;
  time += 6 * min;
  a.tick([], yes, [
    { ...reply, source: "deepseek" },
    { ...reply, at: new Date(base - 1).toISOString() },
  ]);
  assert.equal(a.read().alarms.length, 1);
  a.tick([], yes, [reply]);
  assert.equal(a.read().alarms.length, 0);
  time += 10 * min;
  assert.deepEqual(a.tick([], yes), []);
});
test("acknowledging, disabling or changing inactivity detection preserves manual reminders", () => {
  let now = base;
  const s = store();
  const a = createReminders(s, () => now);
  a.setQuiet(10);
  a.schedule(mock("b"), 30);
  a.tick([mock()], yes);
  now += 11 * min;
  assert.equal(a.tick([mock()], yes).length, 1);
  a.setQuiet(0);
  assert.equal(a.read().alarms.length, 1);
  const restored = createReminders(s, () => now);
  assert.equal(restored.read().quiet, 0);
  now += 20 * min;
  assert.equal(restored.tick([mock()], yes)[0].id, "b");
});
test("a question beats snooze and due reminders come before review without a repeated session", () => {
  let time = base;
  const a = createReminders(store(), () => time);
  const wait = mock("w", "waiting"),
    later = mock("l", "idle"),
    review = mock("v", "idle"),
    due = mock("d", "idle");
  a.schedule(later, 30);
  a.schedule(wait, 30);
  a.schedule(due, 10);
  time += 11 * min;
  a.tick([], yes);
  const page = {
    revision: 1,
    items: [review, wait, due, later],
  } as SessionsResponse;
  const board = buildDispatch(
    [page],
    [],
    [],
    [review, later].map((r) => ({ ...r, at: base - 10, seen: false })),
    a.read().alarms,
  );
  assert.deepEqual(board.rows, [wait, due, review, later]);
  assert.equal(nextTask(board, review), wait);
  assert.deepEqual(board.groups.later, [later]);
  assert.deepEqual(board.groups.due, [due]);
});
test("malformed storage and unavailable persistent storage still allow a one-shot timer", () => {
  let time = base;
  const s = store();
  s.setItem("agenthud.workbench.alarm.x", "bad");
  s.setItem = () => {
    throw new Error("unavailable");
  };
  const a = createReminders(s, () => time);
  a.schedule(mock(), 10);
  time += min * 11;
  assert.equal(a.tick([], yes).length, 1);
  time += min * 11;
  assert.deepEqual(a.tick([], yes), []);
});
