import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adjustText,
  normal,
  textKey,
  validScale,
} from "../src/panel/text-scale.ts";
import {
  chatDraftKey,
  submitDraft,
  setDraftText,
  helperBlocked,
} from "../src/panel/inline-session-state.ts";
test("overview and conversation change independently, with shared reset and safe bounds", () => {
  const chat = adjustText(normal, "chat", 1);
  assert.deepEqual(chat, { overview: 100, chat: 110 });
  const both = adjustText(chat, "both", 1);
  assert.deepEqual(both, { overview: 110, chat: 120 });
  assert.deepEqual(adjustText(both, "both", 0), normal);
  assert.deepEqual(adjustText(both, "overview", -1), {
    overview: 100,
    chat: 120,
  });
  const max = { overview: 150, chat: 80 };
  assert.deepEqual(validScale(max), max);
  assert.deepEqual(adjustText(max, "overview", 1), max);
  assert.deepEqual(adjustText(max, "chat", -1), max);
  for (const overview of [0, 99, 160, NaN, "100", null])
    assert.equal(validScale({ overview, chat: 100 }), undefined);
});
test("Ctrl zoom accepts shifted + and numpad, leaves IME and unmodified keys alone", () => {
  const key = {
    ctrlKey: true,
    metaKey: false,
    isComposing: false,
    keyCode: 0,
    key: "=",
    code: "Equal",
  };
  for (const k of ["+", "="]) assert.equal(textKey({ ...key, key: k }), 1);
  assert.equal(textKey({ ...key, key: "-", code: "Minus" }), -1);
  assert.equal(textKey({ ...key, key: "", code: "NumpadSubtract" }), -1);
  assert.equal(textKey({ ...key, key: "", code: "NumpadAdd" }), 1);
  assert.equal(textKey({ ...key, key: "0" }), 0);
  for (const extra of [
    { keyCode: 229 },
    { isComposing: true },
    { ctrlKey: false },
    { key: "a" },
  ])
    assert.equal(textKey({ ...key, ...extra }), undefined);
});
test("known prelaunch failures keep the draft for one manual retry without relaxing delivery uncertainty", async () => {
  const target = {
    kind: "session",
    client: "codex",
    sessionId: "tmp44",
  } as const;
  const key = chatDraftKey(target);
  setDraftText(key, "中文草稿");
  const error =
    "Windows is ending the session; the helper program was not started";
  assert.ok(helperBlocked(error));
  assert.ok(!helperBlocked("Windows is ending the session"));
  const failed = await submitDraft(target, async () => {
    throw new Error(error);
  });
  assert.equal(failed?.state, "refused");
  let sent = 0;
  async function send(_: unknown, v: string) {
    assert.equal(v, "中文草稿");
    sent++;
    return { state: "taken" as const };
  }
  await Promise.all([submitDraft(target, send), submitDraft(target, send)]);
  assert.equal(sent, 1);
});
