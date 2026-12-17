import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  IslandEvent,
  Session,
  SessionsResponse,
} from "@agent-hud/protocol";
import { createHistory } from "../src/panel/reply-history.ts";
import { buildDispatch, nextTask } from "../src/panel/dispatch.ts";
import {
  distinctPins,
  localFirst,
  sessionKey,
  toggleLocalPin,
  toggleSessionPin,
  getLocalPins,
  getSessionPins,
} from "../src/panel/session-pins.ts";
import { sessionProjectGroups } from "../src/panel/session-project-groups.ts";
function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}
const now = 1_780_000_000_000;
const hour = 3600000;
const when = (ms: number) => new Date(ms).toISOString();
function event(id: string, at = now - 100, source = "codex"): IslandEvent {
  return {
    source,
    sessionId: id,
    at: when(at),
    kind: "completion",
    id: "event-" + id,
    title: "Sensitive title",
    message: "Private text",
    cwd: "private folder",
  };
}
const session = (
  id: string,
  state: Session["state"] = "idle",
  source = "codex",
  t = now,
) =>
  ({
    id,
    source,
    state,
    title: id,
    updatedAt: when(t),
    project: "demo",
  }) as Session;
const page = (revision: number, ...items: Session[]) =>
  ({ revision, items }) as SessionsResponse;

test("local pins coexist with global pins without moving their project or swapping agents", () => {
  const a = session("a", "idle", "codex", now - hour),
    b = session("same"),
    c = session("same", "idle", "deepseek");
  const recent = {
    ...session("recent", "running", "codex", now + 100),
    project: "other",
  };
  toggleLocalPin(a);
  toggleLocalPin(c);
  toggleSessionPin(c);
  assert.deepEqual(distinctPins(getSessionPins(), getLocalPins()), [
    { source: c.source, id: c.id },
    { source: a.source, id: a.id },
  ]);
  const grouped = sessionProjectGroups([a, b, c, recent], "none");
  assert.deepEqual(
    grouped.map((g) => g.key),
    ["other", "demo"],
  );
  const rank = new Map(getLocalPins().map((p, i) => [sessionKey(p), i]));
  const rows = localFirst(grouped[1].sessions, rank);
  assert.deepEqual(rows.pinned, [c, a]);
  assert.deepEqual(rows.others, [b]);
  toggleSessionPin(c);
  assert.equal(getLocalPins().length, 2);
  toggleLocalPin(a);
  toggleLocalPin(c);
});
test("a completion survives reload, coalesces by source and never persists content", () => {
  const storage = memory(),
    h = createHistory(storage, () => now);
  h.collect([
    event("one"),
    event("one", now - 10000),
    event("one", now - 3000, "deepseek"),
    event(""),
    event("expired", now - 24 * hour),
    event("future", now + hour),
    { ...event("quota"), kind: "quota-reset" },
  ]);
  assert.equal(h.read().length, 2);
  assert.equal(h.read()[0].at, now - 100);
  assert.equal(storage.length, 2);
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)!;
    assert.doesNotMatch(key + storage.getItem(key), /private|sensitive/i);
  }
  h.mark(h.read()[0]);
  const reloaded = createHistory(storage, () => now);
  assert.equal(reloaded.read()[0].seen, true);
  reloaded.collect([event("one")]);
  assert.equal(reloaded.read()[0].seen, true);
  reloaded.collect([event("one", now)]);
  assert.equal(reloaded.read()[0].seen, false);
  h.mark(h.read()[0]);
  assert.equal(h.read()[0].at, now);
});
test("expiry in a stale webview does not overwrite a recent receipt from another", () => {
  let time = now;
  const storage = memory(),
    old = createHistory(storage, () => time),
    fresh = createHistory(storage, () => time);
  old.collect([event("one")]);
  time += 30 * 24 * hour;
  fresh.collect([event("one", time)]);
  old.collect([]);
  assert.equal(old.read().length, 0);
  assert.equal(storage.length, 1);
  old.sync(storage.key(0));
  assert.equal(old.read()[0].at, time);
});
test("30-day unread queue is bounded and malformed records do not block recovery", () => {
  let time = now;
  const storage = memory();
  storage.setItem("agenthud.workbench.receipt.broken", "1");
  storage.setItem("other", "1");
  const h = createHistory(storage, () => time);
  h.collect(Array.from({ length: 345 }, (_, i) => event(String(i), now - i)));
  assert.equal(h.read().length, 300);
  assert.equal(storage.length, 302);
  assert.equal(h.read()[299].id, "299");
  time += 30 * 24 * hour;
  h.collect([]);
  assert.equal(h.read().length, 0);
  assert.equal(storage.length, 2);
});
test("storage failures leave the queue available in memory", () => {
  const blocked = memory();
  blocked.setItem = () => {
    throw Error("quota");
  };
  const h = createHistory(blocked, () => now);
  h.collect([event("x")]);
  h.mark(h.read()[0]);
  assert.equal(h.read()[0].seen, true);
});
test("dispatch prioritizes waiting and unseen, then active, saved, reviewed and excludes unrelated idle rows", () => {
  const a = session("a", "waiting"),
    b = session("b", "running"),
    c = session("c"),
    d = session("d"),
    e = session("e"),
    f = session("f"),
    g = session("g", "unverified");
  const h = createHistory(undefined, () => now);
  h.collect([event("c"), event("f", now - 500), event("b"), event("a")]);
  h.mark(h.read().find((x) => x.id === "f")!);
  const q = buildDispatch(
    [page(10, a, b, c, d, e, f, g), page(9, { ...a, state: "idle" })],
    [d, b],
    [e],
    h.read(),
  );
  assert.deepEqual(
    q.rows.map((x) => x.id),
    ["a", "c", "b", "e", "d", "f"],
  );
  assert.equal(nextTask(q), a);
  assert.equal(nextTask(q, a), c);
  assert.equal(nextTask(q, c), a);
  assert.equal(nextTask(buildDispatch([page(1, b)], [], [], []), b), undefined);
});
test("a reactivated agent supersedes its prior completion without stealing another session's row", () => {
  const old = session("s"),
    active = session("s", "running"),
    other = session("s", "waiting", "claude");
  const q = buildDispatch(
    [page(11, active, other), page(10, old)],
    [old],
    [],
    [{ source: "codex", id: "s", at: now, seen: false }],
  );
  assert.deepEqual(q.rows, [other, active]);
  assert.equal(q.groups.review.length, 0);
});
