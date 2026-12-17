import assert from "node:assert/strict";
import test from "node:test";
import type { IslandEvent, Session } from "@agent-hud/protocol";
import { clearedCards } from "../src/panel/client-reads.ts";
import { createHistory } from "../src/panel/reply-history.ts";
import { parkCard, emptyEnds, mergeEnds } from "../src/ends/end-queue.ts";

const now = Date.parse("2026-12-17T02:02:00Z");
const iso = (at = now) => new Date(at).toISOString();
const event = (id: string, at = now): IslandEvent => ({
  id,
  kind: "completion",
  sessionId: "abc",
  source: "codex",
  at: iso(at),
  turnId: "turn-a",
});
const session = (overrides: Partial<Session> = {}): Session =>
  ({
    id: "abc",
    source: "codex",
    replySeen: true,
    liveFacts: {
      turnId: "turn-a",
      endedAt: iso(),
      outcome: "completed",
      turnStartedAt: iso(now - 1000),
    },
    ...overrides,
  }) as Session;
function store() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => map.delete(k),
    clear: () => map.clear(),
  } as Storage;
}
test("new completion, read without a new event, manual unread, next turn", () => {
  const disk = store(),
    local = createHistory(disk, () => now + 100);
  local.collect([event("a")], [session({ replySeen: false })]);
  assert.equal(local.read()[0].seen, false);
  for (const row of [
    session({ replySeen: undefined }),
    session({ source: "claude" }),
    session({ id: "b" }),
  ]) {
    local.collect([event("a")], [row]);
    assert.equal(local.read()[0].seen, false);
  }
  local.collect([event("a")], [session(), session()]);
  assert.equal(local.read()[0].seen, false);
  local.collect([event("a")], [session()]);
  assert.equal(local.read()[0].seen, true);
  const other = createHistory(disk, () => now + 100);
  other.setSeen(session(), false);
  local.collect([event("a")], [session()]);
  assert.equal(local.read()[0].seen, false);
  other.collect([event("a")], [session()]);
  assert.equal(other.read()[0].seen, false);
  local.collect([{ ...event("b", now + 170), turnId: "turn-b" }], [session()]);
  assert.equal(local.read()[0].at, now + 170);
  assert.equal(local.read()[0].seen, false);
  assert.equal(local.read()[0].markedAt, undefined);
});
test("an unobserved new turn does not clear a manual mark or a newer disk record", () => {
  const disk = store(),
    left = createHistory(disk, () => now + 999),
    right = createHistory(disk, () => now + 999);
  left.collect([event("a")]);
  right.collect([{ ...event("b", now + 200), turnId: "b" }]);
  left.collect([], [session()]);
  assert.equal(left.read()[0].seen, false);
  assert.equal(left.read()[0].at, now + 200);
  right.setSeen(session(), true);
  right.setSeen(session(), false);
  left.collect(
    [],
    [
      session({
        liveFacts: { ...session().liveFacts!, endedAt: iso(now + 200) },
      }),
    ],
  );
  assert.equal(left.read()[0].seen, false);
});
test("an expired event may be checked by exact time, never by title", () => {
  const h = createHistory(undefined, () => now + 1);
  h.collect([event("a")]);
  h.collect(
    [],
    [
      session({
        liveFacts: { ...session().liveFacts!, endedAt: iso(now - 1) },
      }),
    ],
  );
  assert.equal(h.read()[0].seen, false);
  h.collect([], [session()]);
  assert.equal(h.read()[0].seen, true);
});
test("pinned reminders, quotas, other providers and unknown turns remain visible", () => {
  const cleared = clearedCards([session()]);
  assert.ok(cleared(event("1")));
  assert.ok(!cleared({ ...event("2"), turnId: "another" }));
  assert.ok(!cleared(event("hud-local:later:123")));
  assert.ok(!cleared(event("hud-local:quiet:123")));
  assert.ok(!cleared({ ...event("3"), kind: "quota-reset" }));
  assert.ok(!cleared({ ...event("4"), source: "claude" }));
  const next = clearedCards([
    session({
      replySeen: undefined,
      liveFacts: {
        ...session().liveFacts!,
        turnId: "turn-b",
        turnStartedAt: iso(now + 200),
        endedAt: null,
        outcome: null,
      },
    }),
  ]);
  assert.ok(next(event("old")));
  assert.ok(!next(event("later", now + 250)));
});
test("late delivery and merging screens retain only the newest automatic card", () => {
  const card = (id: string, at = now) => ({
    type: "news" as const,
    id,
    at: iso(at),
    event: event(id, at),
  });
  const a = parkCard(emptyEnds, card("1")),
    b = parkCard(emptyEnds, card("2", now + 1));
  assert.equal(parkCard(b, card("1")), b);
  assert.deepEqual(parkCard(a, card("2", now + 1)), b);
  assert.deepEqual(mergeEnds(a, b), b);
  assert.deepEqual(mergeEnds(b, a), b);
  assert.equal(parkCard(a, card("hud-local:later:123")).tail.length, 2);
});
