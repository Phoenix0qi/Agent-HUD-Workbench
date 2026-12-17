import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionChatServices } from "../src/PanelContext";
import {
  cachedTail,
  invalidateTail,
  previewTail,
  readTail,
  withProgress,
} from "../src/panel/chat-tail-cache.ts";
import {
  ChatReadTimeout,
  READ_TIMEOUT_MS,
} from "@agent-hud/ui/lib/read-deadline";
import {
  ChatReadMismatch,
  readForward,
  readWindow,
  resumeSearch,
  type MessagePage,
} from "../src/panel/chat-window.ts";

const make = (read: SessionChatServices["read"]): SessionChatServices => ({
  read,
  targets: async () => ({ sessions: [], starts: [] }),
  send: async () => ({ state: "refused" }),
});
const page = (text: string, end: number, before?: number) =>
  ({
    session: { id: "test", source: "codex" },
    messages: text
      ? [{ id: "m" + end, text, role: "assistant", isPrompt: false }]
      : [],
    nextMessageCursor: end,
    messagesComplete: true,
    messagesTruncatedBefore: before != null,
    previousMessageCursor: before,
  }) as MessagePage;
const read = (service: SessionChatServices, active?: () => boolean) =>
  readTail(service, "codex", "test", undefined, active);
const saved = (service: SessionChatServices) =>
  previewTail(service, "codex", "test");
const fresh = (service: SessionChatServices) =>
  cachedTail(service, "codex", "test");

test("no first-page cutoff: 5th progress page and 13th answer-only page are both reached", async () => {
  const cursors: number[] = [];
  const service = make(async (_id, _src, _cursor, before, progress) => {
    if (before == null) return page("", 1700, 1600);
    if (!progress) cursors.push(before);
    const hit = progress ? 1300 : 500;
    return page(
      before === hit ? (progress ? "update" : "reply") : "",
      before,
      before - 100,
    );
  });
  assert.equal(
    (await read(withProgress(service))).messages?.[0].text,
    "update",
  );
  const first = await read(service);
  assert.equal(first.messagesPending, true);
  assert.equal(saved(service), undefined);
  const found = await read(service);
  assert.equal(found.messages?.[0].text, "reply");
  assert.equal(found.nextMessageCursor, 1700);
  assert.equal(found.previousMessageCursor, 400);
  assert.deepEqual(
    cursors,
    Array.from({ length: 12 }, (_, i) => 1600 - i * 100),
  );
  assert.equal(fresh(service)?.page, found);
});

test("an empty span resumes after an overlapping append, never after a disjoint append or truncation", () => {
  const older = page("", 1000, 300);
  const grown = page("", 1050, 960);
  assert.equal(resumeSearch(grown, older).previousMessageCursor, 300);
  for (const raw of [
    page("", 900, 800),
    page("", 2000, 1300),
    page("new", 1080, 970),
    page("", 0),
  ])
    assert.equal(resumeSearch(raw, older), raw);
});

test("a coalesced re-open after cancellation can still reach a visible reply; leaving stops the scan", async () => {
  let release!: (p: MessagePage) => void;
  let interested = true,
    calls = 0;
  const service = make(async (_id, _src, _cursor, before) => {
    calls++;
    return before == null
      ? new Promise<MessagePage>((resolve) => {
          release = resolve;
        })
      : page("found", before);
  });
  const gone = read(service, () => interested);
  interested = false;
  const current = read(service, () => true);
  assert.equal(gone, current);
  release(page("", 400, 300));
  assert.equal((await current).messages?.[0].text, "found");
  assert.equal(calls, 2);
  invalidateTail(service, "codex", "test");
  const leave = read(service, () => false);
  release(page("", 900, 800));
  await leave;
  assert.equal(calls, 3);
  assert.equal(fresh(service), undefined);
  assert.equal(saved(service)?.page.messages?.[0].text, "found");
});

test("failed, unavailable and pending refreshes retain the exact last good preview without renewing its age", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  let result: MessagePage | undefined = page("first", 25);
  const service = make(async () => {
    if (!result) throw new Error("busy");
    return result;
  });
  const initial = await read(service);
  t.mock.timers.tick(7000);
  result = undefined;
  await assert.rejects(read(service), /busy/);
  for (result of [
    { ...page("", 0), messageNotice: "Offline" },
    { ...page("", 0), messagesPending: true },
  ]) {
    await read(service);
    assert.equal(fresh(service), undefined);
    assert.equal(saved(service)?.page, initial);
    assert.equal(saved(service)?.at, 1000);
    assert.equal(saved(withProgress(service)), undefined);
    assert.equal(previewTail(service, "deepseek", "test"), undefined);
  }
  result = page("", 0);
  await read(service);
  assert.equal(saved(service)?.page.messages?.length, 0);
});

test("native timeout can be retried; receipt from an expired read cannot reach the cache", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let done!: (p: MessagePage) => void,
    first = true;
  const service = make(async () => {
    if (!first) return page("new", 55);
    first = false;
    return new Promise<MessagePage>((resolve) => {
      done = resolve;
    });
  });
  const timeout = assert.rejects(read(service), ChatReadTimeout);
  t.mock.timers.tick(READ_TIMEOUT_MS);
  await timeout;
  assert.equal((await read(service)).messages?.[0].text, "new");
  done(page("old", 35));
  await Promise.resolve();
  assert.equal(fresh(service)?.page.messages?.[0].text, "new");
});

test("identity is verified before accepting a page including forward and previous reads", async () => {
  const service = make(async () => page("wrong session", 880));
  await assert.rejects(readWindow(service, "other", "test"), ChatReadMismatch);
  await assert.rejects(
    readWindow(service, "codex", "other", 0),
    ChatReadMismatch,
  );
  await assert.rejects(
    readWindow(service, "codex", "other", undefined, 100),
    ChatReadMismatch,
  );
  assert.equal(saved(service), undefined);
});

test("skipped older-read errors remain retryable and are never cached as empty success", async () => {
  let offline = true;
  const service = make(async (_id, _src, _cursor, before) => {
    if (before == null) return page("", 300, 200);
    if (offline) throw Error("unavailable");
    return page("recovered", 200);
  });
  await assert.rejects(read(service), /unavailable/);
  assert.equal(fresh(service), undefined);
  offline = false;
  assert.equal((await read(service)).messages?.[0].text, "recovered");
});

test("from the beginning skips tool windows and stops on non-advancing cursors, pending and a bounded batch", async () => {
  let calls = 0;
  const service = make(async (_id, _src, cursor) => {
    calls++;
    const at = cursor ?? 0;
    return at === 500
      ? page("first input", 600)
      : { ...page("", at + 100), messagesComplete: false };
  });
  assert.equal(
    (await readForward(service, "codex", "test", 0, () => true)).messages?.[0]
      .text,
    "first input",
  );
  assert.equal(calls, 6);
  for (const raw of [
    { ...page("", 50), messagesComplete: false },
    { ...page("", 100), messagesPending: true, messagesComplete: false },
  ]) {
    const stuck = make(async () => {
      calls++;
      return raw;
    });
    assert.equal(
      await readForward(stuck, "codex", "test", 50, () => true),
      raw,
    );
  }
  assert.equal(calls, 8);
  const rest = await readForward(service, "codex", "test", 600, () => true);
  assert.equal(rest.nextMessageCursor, 1900);
  assert.equal(calls, 21);
});
