import assert from "node:assert/strict";
import test from "node:test";
import type { Session, IslandEvent } from "@agent-hud/protocol";
import { createHistory, reviewUnread } from "../src/panel/reply-history.ts";
import { clearedCards } from "../src/panel/client-reads.ts";

const row = { source: "codex", id: "pin" } as Session;
const live = { mode: "live" as const, sessions: [row] };
const fail = () => assert.fail("unexpected native error");
const at = Date.now();
const event = {
  kind: "completion",
  id: "event",
  source: row.source,
  sessionId: row.id,
  at: new Date(at).toISOString(),
} as IslandEvent;

test("older dots survive expiry and clear independently of local history", () => {
  const h = createHistory();
  const cli = { source: "codex", id: "cli" };
  h.setSeen(cli, false);
  h.setSeen({ source: "other", id: "pin" }, false);
  h.collect([], [], ["pin"], ["pin"]);
  assert.equal(h.read().filter((r) => !r.seen).length, 3);
  const visible = h.read();
  h.collect([]);
  h.collect([], [], ["pin"], ["pin"]);
  assert.equal(h.read(), visible);
  h.collect([], [], [], ["pin"]);
  assert.equal(h.read().filter((r) => !r.seen).length, 2);
  assert.ok(h.read().some((r) => r.id === cli.id));
});

test("a confirmed read waits for the sidebar and can be reversed", async () => {
  const h = createHistory();
  const writes: boolean[] = [];
  const act = h.manualActions(
    live,
    async (_id, read) => {
      writes.push(read);
      return { revision: "new", previousRevision: "old", unread: !read };
    },
    fail,
  );
  h.collect([], [], ["pin"], ["pin"]);
  const start = reviewUnread(act, row, h.read()[0]);
  await reviewUnread(act, row, h.read()[0]);
  await start;
  assert.equal(h.read()[0].seen, false);
  assert.equal(h.read()[0].pendingRead, true);
  await reviewUnread(act, row, h.read()[0]);
  assert.deepEqual(writes, [true]);
  await act(row, h.read()[0])();
  assert.deepEqual(writes, [true, false]);
  assert.equal(h.read()[0].pendingRead, undefined);
  h.collect([], [], [], ["pin"]);
  assert.equal(h.read()[0].seen, true);
  h.collect([], [], ["pin"], ["pin"]);
  assert.equal(h.read()[0].seen, false);
  assert.deepEqual(writes, [true, false]);
});

test("old menus, newer replies and failed requests cannot remove a dot", async () => {
  const h = createHistory(undefined, () => at);
  let failures = 0;
  const act = h.manualActions(
    live,
    async () => {
      throw Error("conflict");
    },
    () => failures++,
  );
  h.collect([], [], ["pin"], ["pin"]);
  const stale = act(row, h.read()[0]);
  h.collect([event], [], ["pin"], ["pin"]);
  await stale();
  assert.equal(failures, 0);
  await act(row, h.read()[0])();
  assert.equal(failures, 1);
  assert.equal(h.read()[0].pendingRead, undefined);
  assert.equal(h.read()[0].seen, false);
  h.collect([], [], [], ["pin"]);
  assert.equal(h.read()[0].seen, true);
});

test("a later native unread or a new completion never revives waiting", async () => {
  const h = createHistory(undefined, () => at);
  const act = h.manualActions(
    live,
    async () => ({
      revision: "ack",
      previousRevision: "old",
      unread: false,
    }),
    fail,
  );
  h.collect([], [], ["pin"], ["pin"]);
  await act(row, h.read()[0])();
  h.collect([], [], [], ["pin"]);
  assert.equal(h.read()[0].seen, true);
  h.collect([], [], ["pin"], ["pin"]);
  assert.equal(h.read()[0].pendingRead, undefined);
  await act(row, h.read()[0])();
  assert.equal(h.read()[0].pendingRead, true);
  h.collect(
    [{ ...event, at: new Date(at + 2).toISOString() }],
    [],
    ["pin"],
    ["pin"],
  );
  assert.equal(h.read()[0].pendingRead, undefined);
  assert.equal(h.read()[0].seen, false);
});

test("completion alerts follow the sidebar for the matching turn only", () => {
  const s = {
    ...row,
    replySeen: true,
    codexDesktopUnread: true,
    liveFacts: { endedAt: event.at, outcome: "completed" },
  } as Session;
  assert.equal(clearedCards([s])(event), false);
  s.replySeen = false;
  s.codexDesktopUnread = false;
  assert.equal(clearedCards([s])(event), true);
  assert.equal(clearedCards([s])({ ...event, turnId: "other" }), false);
});
