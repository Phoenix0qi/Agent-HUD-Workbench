import { test } from "node:test";
import assert from "node:assert/strict";
import { withMessagePage } from "../src/lib/sessions.ts";

test("a page of messages keeps the selected turn's calls", () => {
  const detail = {
    session: { id: "session-1" },
    turns: [{ id: "turn-1", calls: [{ id: "call-1" }] }],
    turnCalls: { turn: "turn-1", calls: [{ id: "call-1" }] },
    messages: [{ id: "m1" }],
    nextMessageCursor: 100,
    messagesComplete: false,
  };
  // Asked without the turn, a page's detail has no calls.
  const page = {
    session: { id: "session-1" },
    turns: [{ id: "turn-1" }],
    messages: [{ id: "m2" }],
    nextMessageCursor: null,
    messagesComplete: true,
  };
  const merged = withMessagePage(detail, page);
  assert.deepEqual(merged.messages, [{ id: "m1" }, { id: "m2" }]);
  assert.deepEqual(merged.turns, detail.turns);
  assert.deepEqual(merged.turnCalls, detail.turnCalls);
  assert.equal(merged.nextMessageCursor, null);
  assert.equal(merged.messagesComplete, true);
});

test("a failed continuation keeps the previous messages and cursor, retry clears the notice", () => {
  const detail = {
    messages: [{ id: "first" }],
    nextMessageCursor: 123,
    messageNotice: undefined as string | undefined,
  };
  const blocked = withMessagePage(detail, {
    messages: [] as { id: string }[],
    messageNotice: "busy",
  });
  assert.equal(blocked.nextMessageCursor, 123);
  assert.deepEqual(blocked.messages, detail.messages);
  assert.equal(blocked.messageNotice, "busy");
  const success = withMessagePage(blocked, {
    messages: [{ id: "second" }],
    nextMessageCursor: null,
  });
  assert.equal(success.nextMessageCursor, null);
  assert.equal(success.messageNotice, undefined);
  assert.deepEqual(
    success.messages.map((x) => x.id),
    ["first", "second"],
  );
});
