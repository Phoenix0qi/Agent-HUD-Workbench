import assert from "node:assert/strict";
import { test } from "node:test";
import type { Approval, IslandEvent } from "@agent-hud/protocol";
import {
  reconcileIslandCards,
  type IslandQueue,
} from "../src/alerts/island-queue.ts";

const empty: IslandQueue = { cards: [], toPark: [] };
const reply = (id: string, tick: number): IslandEvent => ({
  id,
  kind: "completion",
  at: new Date(1_800_000_000_000 + tick).toISOString(),
  source: "codex",
  sessionId: id,
  message: id,
});
const ids = (items: { id: string }[]) => items.map(({ id }) => id);
const arrive = (state: IslandQueue, events: IslandEvent[], heldId?: string) =>
  reconcileIslandCards(state, [], [], events, { workbench: true, heldId });

test("quick completions replace unattended previews and never replay a displaced reply", () => {
  const [a, b, c] = [reply("A", 0), reply("B", 1), reply("C", 2)];
  const state = arrive(arrive(arrive(empty, [a]), [b]), [c]);
  assert.deepEqual(ids(state.cards), ["C"]);
  assert.deepEqual(ids(state.toPark), ["A", "B"]);
  const replay = arrive(state, [a, b, c]);
  assert.deepEqual(replay, state);
});

test("batch ordering uses actual finish times and last delivery for ties; delayed reads cannot preempt", () => {
  const a = reply("A", 1),
    b = reply("B", 2),
    c = reply("C", 2);
  let state = arrive(empty, [b, a, c]);
  assert.deepEqual(ids(state.cards), ["C", "B", "A"]);
  state = arrive(state, [reply("old", 0)]);
  assert.deepEqual(ids(state.cards), ["C", "B", "A", "old"]);
  assert.deepEqual(state.toPark, []);
});

test("an explicitly selected or actively read card holds its place while the new reply is immediately listed", () => {
  const state = arrive(arrive(empty, [reply("A", 1)]), [reply("B", 2)], "A");
  assert.deepEqual(ids(state.cards), ["A", "B"]);
  assert.deepEqual(state.toPark, []);
  assert.deepEqual(arrive(state, [reply("B", 2)]), state);
});

test("a burst preserves an open question and the 32 most recent unread replies", () => {
  const q: Approval = {
    id: "ask",
    kind: "question",
    title: "Ask",
    source: "codex",
    toolName: "ask",
    input: "",
    sessionId: null,
    createdAt: reply("x", 0).at,
    allowsAlways: false,
  };
  const batch = Array.from({ length: 40 }, (_, i) => reply(String(i), i));
  const state = reconcileIslandCards(empty, [q], [q], batch, {
    workbench: true,
  });
  assert.equal(state.cards.length, 33);
  assert.deepEqual(ids(state.cards).slice(0, 4), ["ask", "39", "38", "37"]);
  const next = reconcileIslandCards(state, [], [], [], { workbench: true });
  assert.equal(next.cards[0].id, "39");
});

test("standard HUD keeps its original order", () => {
  const state = reconcileIslandCards(
    empty,
    [],
    [],
    [reply("A", 1), reply("B", 2)],
    {},
  );
  assert.deepEqual(ids(state.cards), ["A", "B"]);
  assert.deepEqual(state.toPark, []);
});
