import assert from "node:assert/strict";
import { test } from "node:test";
import {
  sessionProjectLabel,
  sessionProjectTitle,
} from "../src/project-path.ts";
import type {
  InspectSendResult,
  InspectTarget,
  Session,
} from "@agent-hud/protocol";
import {
  bindNewDraft,
  chatDraftKey,
  clearDeliveryNotice,
  deliverySummary,
  closeInlineSession,
  getInlineSessionSelection,
  listedSessionMeter,
  openInlineSession,
  openNewInlineSession,
  setDraftText,
  sessionTokenBreakdown,
  submitDraft,
  syncInlineSessionUsage,
  toggleInlineSession,
} from "../src/panel/inline-session-state.ts";

test("a draft typed before targets arrive follows the offered client and folder", async () => {
  const unaddressed = chatDraftKey({
    kind: "new",
    client: "",
    folder: "/delayed",
  });
  const target: InspectTarget = {
    kind: "new",
    client: "codex",
    folder: "/delayed",
  };
  setDraftText(unaddressed, "目标还在加载");
  const key = bindNewDraft(unaddressed, chatDraftKey(target));
  assert.equal(key, chatDraftKey(target));
  assert.equal(
    (
      await submitDraft(target, async (to, words) => {
        assert.deepEqual(to, target);
        assert.equal(words, "目标还在加载");
        return { state: "queued" };
      })
    )?.state,
    "queued",
  );
  assert.equal(
    await submitDraft(
      target,
      async () => {
        throw Error("duplicated orphan");
      },
      unaddressed,
    ),
    undefined,
  );
});

test("resolving a destination with a saved draft leaves both texts recoverable", async () => {
  const unaddressed = chatDraftKey({
    kind: "new",
    client: "",
    folder: "/saved",
  });
  const target: InspectTarget = {
    kind: "new",
    client: "codex",
    folder: "/saved",
  };
  const addressed = chatDraftKey(target);
  setDraftText(unaddressed, "当前草稿");
  setDraftText(addressed, "之前保存的草稿");
  const key = bindNewDraft(unaddressed, addressed);
  assert.equal(key, unaddressed);
  const seen: string[] = [];
  const send = async (
    to: InspectTarget,
    text: string,
  ): Promise<InspectSendResult> => {
    assert.deepEqual(to, target);
    seen.push(text);
    return { state: "queued" };
  };
  await submitDraft(target, send, key);
  assert.equal(bindNewDraft(unaddressed, addressed), addressed);
  await submitDraft(target, send);
  assert.deepEqual(seen, ["当前草稿", "之前保存的草稿"]);
});

test("a pending send stays with its target when the user changes rows", async () => {
  const a: InspectTarget = {
    kind: "session",
    sessionId: "one",
    client: "codex",
  };
  const b: InspectTarget = {
    kind: "session",
    sessionId: "one",
    client: "deepseek",
  };
  const calls: unknown[] = [];
  let settle!: (value: InspectSendResult) => void;
  setDraftText(chatDraftKey(a), "First");
  setDraftText(chatDraftKey(b), "Second");
  const first = submitDraft(a, (target, words) => {
    calls.push([target, words]);
    return new Promise((resolve) => {
      settle = resolve;
    });
  });
  await submitDraft(a, async () => {
    throw Error("double submit");
  });
  await submitDraft(b, async (target, words) => {
    calls.push([target, words]);
    return { state: "taken" };
  });
  settle({ state: "queued" });
  assert.equal((await first)?.state, "queued");
  assert.deepEqual(calls, [
    [a, "First"],
    [b, "Second"],
  ]);
  assert.equal(
    await submitDraft(a, async () => {
      throw Error("sent draft persisted");
    }),
    undefined,
  );
});

test("uncertain delivery requires explicit acknowledgement before resending", async () => {
  const target: InspectTarget = { kind: "new", client: "codex", folder: "" };
  const key = chatDraftKey(target);
  setDraftText(key, "My task");
  assert.equal(
    (
      await submitDraft(target, async () => {
        throw Error("connection closed");
      })
    )?.state,
    "uncertain",
  );
  let retries = 0;
  const retry = async (
    _to: InspectTarget,
    words: string,
  ): Promise<InspectSendResult> => {
    retries++;
    assert.equal(words, "My task");
    return { state: "started" };
  };
  await submitDraft(target, retry);
  assert.equal(retries, 0);
  clearDeliveryNotice(key);
  await submitDraft(target, retry);
  assert.equal(retries, 1);
});

test("selection tracks the client, row, and explicit new conversation mode", () => {
  openInlineSession({ id: "r", source: "codex", title: "One" });
  assert.deepEqual(getInlineSessionSelection(), {
    kind: "session",
    id: "r",
    source: "codex",
    title: "One",
  });
  openNewInlineSession();
  assert.deepEqual(getInlineSessionSelection(), { kind: "new" });
  closeInlineSession();
  assert.equal(getInlineSessionSelection(), null);
});

test("a repeated row closes chat, while an identically named ID from another source switches it", () => {
  closeInlineSession();
  const codex = { id: "shared", source: "codex", title: "Codex" };
  const other = { ...codex, source: "deepseek", title: "DeepSeek" };
  toggleInlineSession(codex);
  toggleInlineSession(other);
  assert.deepEqual(getInlineSessionSelection(), { kind: "session", ...other });
  toggleInlineSession(other);
  assert.equal(getInlineSessionSelection(), null);
});

test("duplicate titles retain the chosen session's identity and tokens but no unrelated row fields", () => {
  const selected = {
    id: "b",
    source: "codex",
    title: "导出报表",
    project: "D:/工作/报表",
    titleHint: "#bedff012 · 公式",
  };
  const row = {
    ...selected,
    tokens: 2222,
    logPath: "/hidden/path",
    model: "unrelated",
    contextTokens: 1024,
  };
  openInlineSession(row);
  assert.deepEqual(getInlineSessionSelection(), {
    kind: "session",
    ...selected,
    tokens: 2222,
  });
  closeInlineSession();
});

test("the open chat meters follow its source and ID across list refreshes", () => {
  const usage = {
    input: 200,
    output: 20,
    reasoning: 2,
    cacheRead: 3,
    cacheWrite: 0,
    total: 225,
  };
  const row: Session = {
    source: "codex",
    id: "shared",
    title: "导出",
    cwd: null,
    model: "",
    tokens: 225,
    usage,
    updatedAt: "2026-01-11T20:00:00Z",
    state: "idle",
    cost: null,
    contextPercent: null,
    logPath: null,
    parentId: null,
  };
  openInlineSession(row);
  const initial = getInlineSessionSelection();
  syncInlineSessionUsage([{ ...row, source: "other", tokens: 1 }]);
  syncInlineSessionUsage([
    { ...row, updatedAt: "2026-01-10T20:00:00Z", tokens: 150 },
  ]);
  syncInlineSessionUsage([{ ...row, usage: undefined }]);
  assert.equal(getInlineSessionSelection(), initial);
  syncInlineSessionUsage([{ ...row, usage: { ...usage } }]);
  assert.equal(getInlineSessionSelection(), initial);
  const next = { ...usage, input: 210, total: 235 };
  // Filtering the list can hide the selected chat while a sub-agent continues
  // adding to its token total. Its parent's updatedAt need not change.
  const current = { ...row, tokens: 235, usage: next };
  assert.equal(listedSessionMeter(row, [], [current]), current);
  assert.equal(listedSessionMeter(row, [row], [current]), current);
  assert.equal(
    listedSessionMeter(row, [{ ...row, id: "different" }], []),
    undefined,
  );
  assert.equal(listedSessionMeter(row, [current], []), current);
  const newest = { ...current, updatedAt: "2026-01-12T01:00:00Z" };
  assert.equal(listedSessionMeter(row, [newest], [current]), newest);
  syncInlineSessionUsage([current], 12);
  // A delayed measuring copy still has the preceding snapshot's totals.
  syncInlineSessionUsage([row], 11);
  assert.deepEqual(getInlineSessionSelection(), {
    ...initial,
    tokens: 235,
    usage: next,
  });
  syncInlineSessionUsage([{ ...row, tokens: 236, usage: undefined }]);
  assert.deepEqual(getInlineSessionSelection(), {
    ...initial,
    tokens: 236,
    usage: undefined,
  });
  closeInlineSession();
  syncInlineSessionUsage([row]);
  assert.equal(getInlineSessionSelection(), null);
});

test("a project-only move changes the current header without changing the draft or meter", async () => {
  const row = {
    id: "move",
    source: "codex",
    title: "核对明细",
    tokens: 43,
    project: "D:/旧目录",
    cwd: "D:/旧目录",
    projectLabel: "上月",
    updatedAt: "2026-01-10T20:00:00Z",
  } as Session;
  const target = {
    kind: "session",
    client: row.source,
    sessionId: row.id,
  } as const;
  const moved = { ...row, project: "D:/新目录", projectLabel: "本月" };
  openInlineSession(row);
  setDraftText(chatDraftKey(target), "原草稿");
  const before = getInlineSessionSelection();
  syncInlineSessionUsage([{ ...moved, source: "claude" }], 8);
  assert.equal(before, getInlineSessionSelection());
  assert.equal(listedSessionMeter(row, [moved], [row], 9, 8), moved);
  assert.equal(listedSessionMeter(row, [row], [moved], 8, 9), moved);
  syncInlineSessionUsage([moved], 9);
  const after = getInlineSessionSelection();
  assert(after?.kind === "session");
  assert.equal(after.project, moved.project);
  assert.equal(after.tokens, row.tokens);
  assert.equal(sessionProjectLabel(after, "未分配"), "本月");
  assert.equal(sessionProjectTitle(after), "本月\nD:/新目录\ncwd · D:/旧目录");
  syncInlineSessionUsage([row], 8);
  syncInlineSessionUsage([{ ...moved }], 9);
  assert.equal(after, getInlineSessionSelection());
  syncInlineSessionUsage(
    [{ ...row, project: null, projectless: true, projectLabel: undefined }],
    10,
  );
  const none = getInlineSessionSelection();
  assert(none?.kind === "session");
  assert.equal(none.projectLabel, undefined);
  assert.equal(none.project, null);
  assert.equal(sessionProjectLabel(none, "未分配"), "未分配");
  assert.equal(sessionProjectTitle(none, "未分配"), "未分配\ncwd · D:/旧目录");
  syncInlineSessionUsage(
    [{ ...row, project: null, projectLabel: undefined, cwd: "D:/其他" }],
    11,
  );
  const folder = getInlineSessionSelection();
  assert(folder?.kind === "session");
  assert.equal(sessionProjectLabel(folder, "未分配"), "其他");
  const result = await submitDraft(target, async (to, words) => {
    assert.deepEqual(to, target);
    assert.equal(words, "原草稿");
    return { state: "taken" };
  });
  assert.equal(result?.state, "taken");
  closeInlineSession();
});

test("a breakdown must consist of recorded counts that add up to the session total", () => {
  const usage = {
    total: 10,
    input: 4,
    output: 2,
    reasoning: 1,
    cacheRead: 3,
    cacheWrite: 0,
  };
  assert.deepEqual(sessionTokenBreakdown({ tokens: 10, usage }), usage);
  assert.equal(
    sessionTokenBreakdown({ tokens: 10, usage: { ...usage, total: 11 } }),
    undefined,
  );
  assert.equal(
    sessionTokenBreakdown({ tokens: 10, usage: { ...usage, input: 8 } }),
    undefined,
  );
  assert.equal(
    sessionTokenBreakdown({
      tokens: 10,
      usage: { ...usage, input: -1, output: 7 },
    }),
    undefined,
  );
  assert.equal(sessionTokenBreakdown({ tokens: NaN, usage }), undefined);
});

test("only a confirmed steer reports delivery to the turn in progress", () => {
  const t = (key: string) => key;
  assert.equal(
    deliverySummary({ state: "taken", steered: true }, t),
    "Added to the current turn.",
  );
  assert.equal(deliverySummary({ state: "queued" }, t), "Message queued.");
  assert.equal(
    deliverySummary({ state: "taken" }, t),
    "Message received by the session.",
  );
  assert.equal(deliverySummary({ state: "uncertain" }, t), "");
});

test("the primary and queue actions share one pending draft and cannot submit it twice", async () => {
  const target: InspectTarget = {
    kind: "session",
    client: "codex",
    sessionId: "running",
  };
  const key = chatDraftKey(target);
  setDraftText(key, "追加内容");
  let accept!: (result: InspectSendResult) => void;
  let calls = 0;
  const deliver = async () => {
    calls += 1;
    return new Promise<InspectSendResult>((resolve) => {
      accept = resolve;
    });
  };
  const sent = submitDraft(target, deliver);
  assert.equal(await submitDraft(target, deliver), undefined);
  accept({ state: "taken", steered: true });
  assert.equal((await sent)?.steered, true);
  assert.equal(await submitDraft(target, deliver), undefined);
  assert.equal(calls, 1);
});
