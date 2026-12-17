import test from "node:test";
import assert from "node:assert/strict";
import type { SessionMessage, InspectTarget } from "@agent-hud/protocol";
import {
  acceptedReceipt,
  ChatOutbox,
  noteDelivery,
} from "../src/panel/chat-outbox.ts";
import type { SessionChatServices } from "../src/PanelContext.tsx";

const target: InspectTarget = {
  kind: "session",
  client: "codex",
  sessionId: "one",
};
const row = (id: string, at: number, words = "中文输入") =>
  ({
    id,
    text: words,
    isPrompt: true,
    timestamp: new Date(at).toISOString(),
  }) as SessionMessage;
const received = (sent = 1200) =>
  acceptedReceipt(target, "中文输入", { state: "taken", steered: true }, sent)!;

test("only accepted typed messages receive a temporary row, on the exact target", () => {
  for (const state of ["uncertain", "refused", "expired"] as const)
    assert.equal(acceptedReceipt(target, "a", { state }, 0), undefined);
  assert.equal(
    acceptedReceipt(target, "a", { state: "taken", sessionId: "other" }, 0),
    undefined,
  );
  assert.equal(
    acceptedReceipt(target, "/goal 解决", { state: "taken" }, 0),
    undefined,
  );
  assert.equal(acceptedReceipt(target, " ", { state: "taken" }, 0), undefined);
  const queued = acceptedReceipt(target, "xy", { state: "queued" }, 5)!;
  assert.ok(queued.queued);
  assert.equal(queued.text, "xy");
  assert.equal(queued.id, "one");
  const start = acceptedReceipt(
    { kind: "new", folder: "E:/local", client: "codex" },
    "abc",
    { state: "started", sessionId: "chat" },
    12,
  );
  assert.equal(start?.id, "chat");
});

test("matching requires the same source, thread, prompt, words and time", () => {
  const box = new ChatOutbox();
  const receipt = received();
  box.insert(receipt);
  box.insert(receipt);
  assert.equal(box.get("codex", "one").length, 1);
  assert.equal(box.get("codex", "two").length, 0);
  assert.equal(box.get("claude", "one").length, 0);
  const unrelated = [
    row("old", 1199),
    row("other", 1400, "中文输入2"),
    { ...row("no-time", 1400), timestamp: null },
    { ...row("answer", 2000), isPrompt: false },
  ];
  assert.deepEqual(box.pending("codex", "one", unrelated, true), [receipt]);
  const echo = [...unrelated, row("mine", 1300)];
  assert.deepEqual(box.pending("codex", "one", echo), []);
  assert.equal(box.get("codex", "one").length, 1);
  box.pending("codex", "one", echo, true);
  assert.equal(box.get("codex", "one").length, 0);
});

test("a single echoed prompt never clears two identical submissions", () => {
  const box = new ChatOutbox();
  const a = received(1200),
    b = received(1210);
  box.insert(a);
  box.insert(b);
  const echo = row("a", 1400);
  assert.deepEqual(box.pending("codex", "one", [echo], true), [b]);
  assert.deepEqual(box.pending("codex", "one", [echo], true), [b]);
  assert.deepEqual(
    box.pending("codex", "one", [echo, row("b", 1500)], true),
    [],
  );
  const first = acceptedReceipt(target, "  A\nB  ", { state: "queued" }, 1600)!;
  box.insert(first);
  assert.deepEqual(
    box.pending("codex", "one", [row("c", 2000, "A\r\nB")], true),
    [],
  );
});

test("pending views are bounded and subscribers can detach", () => {
  const box = new ChatOutbox();
  let n = 0;
  const off = box.subscribe(() => n++);
  for (let i = 0; i < 20; i++) box.insert(received(i));
  off();
  assert.equal(box.get("codex", "one").length, 12);
  for (let i = 0; i < 20; i++)
    box.insert({ ...received(i), id: String(i), text: "x".repeat(58000) });
  assert.equal(n, 20);
  assert.equal(box.get("codex", "one").length, 0);
  let chars = 0;
  for (let i = 0; i < 20; i++)
    for (const r of box.get("codex", String(i))) chars += r.text.length;
  assert.ok(chars > 0 && chars <= 512 * 1024);
});

test("a disconnected workbench cannot trigger a second send or publish an uncertain draft", () => {
  let calls = 0;
  const service = {
    receipts: {
      postMessage() {
        calls++;
        throw Error("closed");
      },
    },
  } as unknown as SessionChatServices;
  noteDelivery(service, target, "待核对", { state: "uncertain" }, 1);
  noteDelivery(service, target, "命令", { state: "refused" }, 1);
  assert.equal(calls, 0);
  noteDelivery(service, target, "已排队", { state: "queued" }, 1);
  assert.equal(calls, 1);
});

test("native queue wins by exact receipt, follows edits and drops cancelled entries", () => {
  const box = new ChatOutbox();
  const written = acceptedReceipt(
    target,
    "补充说明",
    { state: "queued", queueReceipt: "agent-hud:a" },
    1000,
  )!;
  box.insert(written);
  const initial = [
    { id: "001", queuedAt: 700, text: "原窗口排队", receipt: null },
    { id: "002", queuedAt: 1100, text: "补充说明", receipt: "agent-hud:a" },
  ];
  const current = box.pending("codex", "one", [], true, initial);
  assert.deepEqual(
    current.map((r) => r.text),
    ["原窗口排队", "补充说明"],
  );
  assert.equal(box.get("codex", "one").length, 0);
  assert.deepEqual(
    box
      .pending("codex", "one", [], true, [
        { ...initial[1], text: "改过的说明" },
      ])
      .map((r) => r.text),
    ["改过的说明"],
  );
  assert.equal(box.pending("codex", "one", [], true, []).length, 0);
});
test("identical but separately queued inputs are not merged", () => {
  const box = new ChatOutbox();
  box.insert(
    acceptedReceipt(
      target,
      "相同",
      { state: "queued", queueReceipt: "agent-hud:a" },
      1200,
    )!,
  );
  const queue = [
    { id: "b", text: "相同", queuedAt: 1300, receipt: "agent-hud:b" },
  ];
  assert.equal(box.pending("codex", "one", [], true, queue).length, 2);
});
