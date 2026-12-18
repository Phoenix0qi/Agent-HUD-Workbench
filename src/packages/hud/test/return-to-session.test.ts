import assert from "node:assert/strict";
import { test } from "node:test";
import type { IslandEvent, Session } from "@agent-hud/protocol";
import {
  closeInlineSession,
  getInlineSessionSelection,
  syncInlineSessionUsage,
} from "../src/panel/inline-session-state.ts";
import {
  returnToSession,
  shouldCloseAfterReturn,
} from "../src/panel/return-to-session.ts";
import { replyHistory } from "../src/panel/reply-history.ts";
import {
  getSessionFind,
  setSessionFind,
  locateSession,
  enterDispatch,
  leaveDispatch,
} from "../src/panel/session-find.ts";

import {
  isPanelManuallyLocked,
  lockPanel,
} from "../src/panel/workbench-layout.ts";

const now = Date.now();
const event: IslandEvent = {
  id: "evt",
  kind: "completion",
  at: new Date(now).toISOString(),
  source: "codex",
  sessionId: "42",
};
const rows = ["claude", "codex"].map(
  (source) =>
    ({
      id: "42",
      source,
      title: "Same title",
      cwd: "/" + source,
      updatedAt: event.at,
      tokens: 12,
    }) as Session,
);
test("opening is explicit, ID scoped and idempotent for the same session", () => {
  for (const patch of [
    { sessionId: undefined },
    { source: " " },
    { kind: "quota-reset" as const },
  ]) {
    assert.equal(returnToSession({ ...event, ...patch }, rows, "?"), false);
    assert.equal(getInlineSessionSelection(), null);
  }
  assert.equal(returnToSession(event, rows, "?"), true);
  const first = getInlineSessionSelection();
  assert.ok(
    first?.kind === "session" &&
      first.id === "42" &&
      first.source === "codex" &&
      first.cwd === "/codex",
  );
  returnToSession(event, rows, "?");
  const again = getInlineSessionSelection();
  assert.ok(again?.kind === "session" && first.arrival !== again.arrival);
  assert.equal(shouldCloseAfterReturn(first), false);
  assert.equal(shouldCloseAfterReturn(again), true);
  assert.equal(shouldCloseAfterReturn({ ...again, source: "claude" }), false);
  closeInlineSession();
});
test("a missing snapshot can be filled later by the exact indexed conversation", () => {
  returnToSession(event, [], "Older title");
  syncInlineSessionUsage([rows[0]]);
  const old = getInlineSessionSelection();
  assert.ok(old?.kind === "session" && old.title === "Older title");
  syncInlineSessionUsage(rows);
  const next = getInlineSessionSelection();
  assert.ok(
    next?.kind === "session" &&
      next.title === "Same title" &&
      next.cwd === "/codex",
  );
  closeInlineSession();
});
test("temporary navigation restores search, folds and dispatch until an explicit filter change", () => {
  const pin = { source: "codex", id: "42" };
  setSessionFind({
    filter: "running",
    search: "photo",
    open: true,
    pinsCollapsed: true,
  });
  enterDispatch(null);
  returnToSession(event, rows, "?");
  assert.equal(getSessionFind().filter, "all");
  assert.equal(getSessionFind().search, "");
  locateSession(pin);
  closeInlineSession();
  assert.equal(getSessionFind().filter, "dispatch");
  leaveDispatch();
  assert.equal(getSessionFind().search, "photo");
  assert.equal(getSessionFind().pinsCollapsed, true);
  returnToSession(event, rows, "?");
  setSessionFind({ filter: "unread" });
  closeInlineSession();
  assert.equal(getSessionFind().filter, "unread");
  assert.equal(getSessionFind().locate, undefined);
});
test("an older notification or timer never marks a newer reply read", () => {
  const recent = { ...event, at: new Date(now + 100).toISOString() };
  replyHistory.collect([event, recent]);
  returnToSession(event, rows, "?");
  assert.equal(replyHistory.read()[0].seen, false);
  returnToSession({ ...recent, id: "hud-local:quiet:old" }, rows, "?");
  assert.equal(replyHistory.read()[0].seen, false);
  returnToSession(recent, rows, "?");
  assert.equal(replyHistory.read()[0].seen, true);
  closeInlineSession();
});

test("viewing a matching completion syncs its read once, never from a timer or a different turn", async () => {
  const current = {
    ...rows[1],
    liveFacts: { turnId: "latest" },
    codexReadState: { revision: "native", unread: true },
  } as Session;
  const recent = {
    ...event,
    turnId: "latest",
    at: new Date(now + 200).toISOString(),
  };
  replyHistory.collect([recent]);
  const writes: unknown[] = [];
  const manual = replyHistory.manualActions(
    { mode: "live", sessions: [current] },
    async (...args) => {
      writes.push(args);
      return { unread: false, previousRevision: "native", revision: "read" };
    },
    () => assert.fail("unexpected failure"),
  );
  for (const wrong of [{ turnId: "older" }, { id: "hud-local:quiet:old" }]) {
    returnToSession({ ...recent, ...wrong }, [current], "?", manual);
    assert.equal(replyHistory.read()[0].seen, false);
  }
  returnToSession(recent, [current], "?", manual);
  returnToSession(recent, [current], "?", manual);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(writes, [["42", true, "native"]]);
  assert.equal(replyHistory.read()[0].codex?.revision, "read");
  closeInlineSession();
});

test("preview holds the panel only until leaving it, an explicit lock takes precedence", () => {
  try {
    returnToSession(event, rows, "?");
    assert.equal(isPanelManuallyLocked(), false);
    returnToSession(event, rows, "?");
    assert.equal(isPanelManuallyLocked(), false);
    lockPanel(false);
    lockPanel(true);
    assert.equal(isPanelManuallyLocked(), true);
    closeInlineSession();
    returnToSession(event, rows, "?");
    assert.equal(isPanelManuallyLocked(), true);
    lockPanel(false);
    assert.equal(isPanelManuallyLocked(), false);
  } finally {
    closeInlineSession();
    lockPanel(false);
  }
});
