import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionChatServices } from "../src/PanelContext";
import {
  cachedTail,
  CHAT_POLL_MS,
  invalidateTail,
  previewTail,
  readTail,
} from "../src/panel/chat-tail-cache.ts";

type Page = Awaited<ReturnType<SessionChatServices["read"]>>;
const page = (text: string) => ({ messages: [{ text }] }) as Page;
const fake = (read: SessionChatServices["read"]): SessionChatServices => ({
  read,
  targets: async () => ({ sessions: [], starts: [] }),
  send: async () => ({ state: "refused" }),
});

test("overlapping reads share work; fresh tails stay scoped to transport, source and ID", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  let calls = 0;
  const service = fake(async (id, source) => {
    calls++;
    return page(source + "/" + id);
  });
  const a = readTail(service, "codex", "same");
  assert.equal(readTail(service, "codex", "same"), a);
  await a;
  assert.equal(
    cachedTail(service, "codex", "same")?.page.messages?.[0]?.text,
    "codex/same",
  );
  assert.equal(cachedTail(service, "deepseek", "same"), undefined);
  assert.equal(cachedTail({ ...service }, "codex", "same"), undefined);
  await readTail(service, "deepseek", "same");
  assert.equal(calls, 2);
  t.mock.timers.tick(CHAT_POLL_MS);
  assert.equal(cachedTail(service, "codex", "same"), undefined);
  assert.equal(
    previewTail(service, "codex", "same")?.page.messages?.[0]?.text,
    "codex/same",
  );
  t.mock.timers.tick(3 * 60 * 1000);
  assert.equal(previewTail(service, "codex", "same"), undefined);
});

test("an in-flight read begun before send cannot overwrite the fresh receipt-era page", async () => {
  let release!: (p: Page) => void;
  let first = true;
  const service = fake(async () => {
    if (first) {
      first = false;
      return new Promise<Page>((r) => {
        release = r;
      });
    }
    return page("fresh");
  });
  const stale = readTail(service, "c", "s");
  invalidateTail(service, "c", "s");
  await readTail(service, "c", "s");
  release(page("old"));
  await stale;
  assert.equal(
    cachedTail(service, "c", "s")?.page.messages?.[0]?.text,
    "fresh",
  );
});

test("pending, unavailable, very large and rejected reads never mask the next retry", async () => {
  const pages = [
    { ...page(""), messagesPending: true },
    { ...page(""), messageNotice: "Unavailable" },
    page("x".repeat(262145)),
  ];
  const service = fake(async () => {
    const p = pages.shift();
    if (!p) throw Error("read failed");
    return p;
  });
  for (let i = 0; i < 3; i++) {
    await readTail(service, "c", "s");
    assert.equal(cachedTail(service, "c", "s"), undefined);
  }
  await assert.rejects(readTail(service, "c", "s"), /read failed/);
  assert.equal(cachedTail(service, "c", "s"), undefined);
});
