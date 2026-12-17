import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionChatServices } from "../src/PanelContext";
import {
  reconcileChatTail,
  skipEmptyHistory,
} from "../src/panel/chat-tail-history.ts";
import {
  cachedTail,
  invalidateTail,
  previewTail,
  readTail,
  withProgress,
} from "../src/panel/chat-tail-cache.ts";

type Page = Awaited<ReturnType<SessionChatServices["read"]>>;
const row = (id: string, text = id) => ({
  id,
  text,
  role: "assistant",
  isPrompt: false,
});
const page = (ids: string[], end: number, previous?: number): Page =>
  ({
    session: { id: "fixture" },
    messages: ids.map((id) => row(id)),
    nextMessageCursor: end,
    previousMessageCursor: previous,
    messagesTruncatedBefore: previous != null,
    messagesComplete: true,
  }) as Page;
const names = (p: Page) => p.messages?.map((row) => row.id);
const noBridge = async (): Promise<Page> => {
  throw Error("unexpected forward read");
};

test("an incomplete or tool-only tail holds the screen, including a large manually paged history", async () => {
  const old = page(
    Array.from({ length: 560 }, (_, i) => "m" + i),
    150,
    14,
  );
  old.messages![0].text = "x".repeat(530000);
  const pending = await reconcileChatTail(
    old,
    { ...page([], 151), messagesPending: true },
    noBridge,
  );
  assert.equal(pending.page.messages, old.messages);
  assert.equal(pending.page.messagesPending, true);
  const sparse = await reconcileChatTail(old, page([], 3000000, 100), noBridge);
  assert.equal(sparse.page.messages, old.messages);
  assert.equal(sparse.page.previousMessageCursor, 14);
  assert.equal(sparse.page.nextMessageCursor, 3000000);
  assert.equal(sparse.provisional, true);
  const beyond = await reconcileChatTail(
    old,
    page([], 3000000, 2000000),
    noBridge,
  );
  assert.equal(
    beyond.page.nextMessageCursor,
    150,
    "don't mark an unexamined gap as read",
  );
});

test("a thin reply after a disjoint tool window joins both sides only after verifying the gap", async () => {
  const old = page(["old"], 100, 17);
  const empty = await reconcileChatTail(old, page([], 500, 299), noBridge);
  const thin = page(["reply"], 550, 340);
  const calls: number[] = [];
  const joined = await reconcileChatTail(empty.page, thin, async (cursor) => {
    calls.push(cursor);
    return cursor === 100
      ? { ...page(["intervening"], 230), messagesComplete: false }
      : page(["prompt", "reply"], 550);
  });
  assert.deepEqual(calls, [100, 230]);
  assert.deepEqual(names(joined.page), [
    "old",
    "intervening",
    "prompt",
    "reply",
  ]);
  assert.equal(joined.page.previousMessageCursor, 17);
  assert.equal(joined.page.nextMessageCursor, 550);
  assert.equal(joined.provisional, false);
  thin.messages![0].text = "the completed reply";
  const update = await reconcileChatTail(joined.page, thin, noBridge);
  assert.equal(update.page.messages?.at(-1)?.text, "the completed reply");
  assert.deepEqual(names(update.page), names(joined.page));
});

test("distant, replaced, cleared or unavailable logs retain their native paging and error semantics", async () => {
  const old = page(["old"], 100, 1),
    latest = page(["new"], 5000, 4000);
  let calls = 0;
  const distant = await reconcileChatTail(old, latest, async (cursor) => {
    calls++;
    return page([], cursor + 10);
  });
  assert.equal(calls, 2);
  assert.equal(distant.page, latest);
  for (const native of [
    page([], 0),
    page([], 50, 30),
    { ...page([], 5000, 4000), messageNotice: "offline" },
  ]) {
    assert.equal((await reconcileChatTail(old, native, noBridge)).page, native);
  }
  let active = true;
  const cancelled = await reconcileChatTail(
    old,
    latest,
    async (cursor) => {
      active = false;
      return page([], cursor + 10);
    },
    () => active,
  );
  assert.equal(cancelled.page.messages, old.messages);
  const big = page(
    Array.from({ length: 400 }, (_, i) => "m" + i),
    150,
    1,
  );
  const thin = page(["after-cap"], 250, 145);
  assert.equal((await reconcileChatTail(big, thin, noBridge)).page, thin);
});

test("provisional replies preserve a bounded stale preview without becoming a fresh tail", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const old = page(["to-keep"], 100, 4);
  let next = old;
  const service: SessionChatServices = {
    read: async () => next,
    targets: async () => ({ sessions: [], starts: [] }),
    send: async () => ({ state: "refused" }),
  };
  await readTail(service, "codex", "same");
  invalidateTail(service, "codex", "same");
  assert.equal(cachedTail(service, "codex", "same"), undefined);
  next = page([], 2500000, 2100000);
  assert.deepEqual(names(await readTail(service, "codex", "same")), [
    "to-keep",
  ]);
  assert.equal(cachedTail(service, "codex", "same"), undefined);
  assert.deepEqual(names(previewTail(service, "codex", "same")!.page), [
    "to-keep",
  ]);
  assert.equal(previewTail(service, "deepseek", "same"), undefined);
  t.mock.timers.tick(180001);
  assert.equal(previewTail(service, "codex", "same"), undefined);
  next = page([], 0);
  assert.deepEqual(names(await readTail(service, "codex", "same")), []);
});

test("tool-only tails recover visible messages while keeping the forward boundary", async () => {
  const seen: number[] = [];
  const latest = page([], 1200, 800);
  const restored = await skipEmptyHistory(latest, async (at) => {
    seen.push(at);
    return at === 800 ? page([], 800, 400) : page(["a", "b"], 400, 100);
  });
  assert.deepEqual(seen, [800, 400]);
  assert.deepEqual(
    restored.messages?.map((m) => m.id),
    ["a", "b"],
  );
  assert.equal(restored.nextMessageCursor, 1200);
  assert.equal(restored.previousMessageCursor, 100);
  assert.equal(restored.messagesTruncatedBefore, true);
  assert.deepEqual(latest.messages, []);
});

test("empty history recovery is bounded and does not follow repeated or invalid cursors", async () => {
  let calls = 0;
  const raw = page([], 100, 90);
  let result = await skipEmptyHistory(raw, async (at) => {
    calls++;
    return page([], at, at - 1);
  });
  assert.equal(calls, 3);
  assert.equal(result.previousMessageCursor, 87);
  for (const prior of [
    page([], 100, 90),
    page([], 100, 91),
    { ...raw, messagesPending: true },
    { ...raw, messageNotice: "unavailable" },
  ]) {
    result = await skipEmptyHistory(raw, async () => prior);
    assert.equal(result, raw);
  }
  let active = true;
  const cancelled = await skipEmptyHistory(
    raw,
    async () => {
      active = false;
      return page(["other"], 90);
    },
    () => active,
  );
  assert.equal(cancelled, raw);
  const finish = await skipEmptyHistory(raw, async () => page(["first"], 90));
  assert.equal(finish.messagesTruncatedBefore, false);
});

test("progress and final-only views are independently cached and invalidated together", async () => {
  const seen: [number | undefined, boolean | undefined][] = [];
  const service = {
    read: async (_id, _source, _cursor, before, include) => {
      seen.push([before, include]);
      return before == null
        ? page([], 100, 50)
        : page([include ? "update" : "answer"], 50);
    },
  } as SessionChatServices;
  const progress = withProgress(service);
  assert.equal(progress, withProgress(service));
  await readTail(service, "codex", "one");
  await readTail(progress, "codex", "one");
  assert.deepEqual(seen, [
    [undefined, undefined],
    [50, undefined],
    [undefined, true],
    [50, true],
  ]);
  assert.equal(
    cachedTail(progress, "codex", "one")?.page.messages?.[0]?.id,
    "update",
  );
  assert.equal(
    cachedTail(service, "codex", "one")?.page.messages?.[0]?.id,
    "answer",
  );
  invalidateTail(service, "codex", "one");
  assert.equal(cachedTail(service, "codex", "one"), undefined);
  assert.equal(cachedTail(progress, "codex", "one"), undefined);
});
