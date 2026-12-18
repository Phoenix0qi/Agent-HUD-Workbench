import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  IslandEvent,
  Session,
  SessionsResponse,
} from "@agent-hud/protocol";
import { createHistory, type Receipt } from "../src/panel/reply-history.ts";
import { projectReceipts } from "../src/panel/project-read.ts";
import { previewCount } from "../src/panel/session-project-preferences.ts";
import { sessionKey } from "../src/panel/session-pins.ts";

const now = 1_800_000_000_000;
const event = (id: string, at = now - 100, source = "codex"): IslandEvent => ({
  source,
  sessionId: id,
  id: "reply-" + id,
  kind: "completion",
  at: new Date(at).toISOString(),
  message: "PRIVATE",
  title: "PRIVATE",
});
function storage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    key: (i) => [...entries.keys()][i] ?? null,
    getItem: (k) => entries.get(k) ?? null,
    setItem: (k, v) => entries.set(k, v),
    removeItem: (k) => entries.delete(k),
  };
}

test("project limit accepts positive decimal counts and pasted full-width digits", () => {
  assert.equal(previewCount(" ００１９ "), 19);
  assert.equal(previewCount("42"), 42);
  for (const bad of [
    "",
    " ",
    "0",
    "００",
    "-1",
    "+1",
    "1.3",
    "3e2",
    "1,000",
    "9007199254740992",
    "3个",
  ])
    assert.equal(previewCount(bad), undefined, bad);
});

test("lookup ignores visible page, group collapse, source filter, pinning and stale working directory", async () => {
  const rows = [
    { source: "codex", id: "same", project: "D:\\Team\\Demo", cwd: "D:\\Old" },
    {
      source: "deepseek",
      id: "same",
      project: "D:\\Other",
      cwd: "D:\\Team\\Demo",
    },
    { source: "deepseek", id: "third", cwd: "d:/team/DEMO/" },
    { source: "codex", id: "fourth", cwd: "D:\\Team\\Demo", projectless: true },
  ] as Session[];
  const receipts: Receipt[] = rows.map(({ source, id }) => ({
    source,
    id,
    at: now,
    seen: false,
  }));
  receipts.push({
    source: "codex",
    id: "already-read",
    at: now - 20,
    seen: true,
  });
  const data = { items: rows, total: 4 } as SessionsResponse;
  const inProject = await projectReceipts(
    "d:/team/demo",
    receipts,
    async (query) => {
      assert.equal(query.scope, "all");
      assert.equal(query.state, "unread");
      assert.equal(query.projectPreviewLimit, 4);
      assert.deepEqual(
        query.unreadSessions,
        rows.map(({ source, id }) => ({ source, id })),
      );
      return data;
    },
  );
  assert.deepEqual(inProject.local, [receipts[0], receipts[2]]);
  assert.deepEqual(inProject.desktop, []);
  assert.deepEqual(
    (await projectReceipts("unassigned", receipts, async () => data)).local,
    [receipts[3]],
  );
  const empty = await projectReceipts("unassigned", [], async () =>
    assert.fail("empty batch queried"),
  );
  assert.deepEqual(empty.local, []);
  assert.deepEqual(empty.desktop, []);
  await assert.rejects(
    projectReceipts("unassigned", receipts, async () => ({
      ...data,
      nextOffset: 4,
    })),
  );
  await assert.rejects(
    projectReceipts("unassigned", receipts, async () => ({
      ...data,
      total: 5,
    })),
  );
});

test("all 300 project replies survive a reload as read; undo restores original receipts in one publication", () => {
  const s = storage(),
    h = createHistory(s, () => now);
  const events = Array.from({ length: 300 }, (_, i) =>
    event(String(i), now - i - 1),
  );
  h.collect(events);
  const before = h.read();
  let changes = 0;
  h.subscribe(() => changes++);
  const { count, undo } = h.markBatch([...before, before[0]]);
  assert.equal(count, 300);
  assert.equal(changes, 1);
  const reopened = createHistory(s, () => now);
  reopened.collect(events);
  assert.equal(reopened.read().length, 300);
  assert(reopened.read().every((r) => r.seen));
  for (let i = 0; i < s.length; i++)
    assert(!s.getItem(s.key(i)!)!.includes("PRIVATE"));
  undo();
  undo();
  assert.equal(changes, 2);
  assert.deepEqual(createHistory(s, () => now).read(), before);
});

test("sweep and undo protect newer replies and explicit user actions even before peer storage events", () => {
  const s = storage(),
    h = createHistory(s, () => now);
  h.collect(["same", "new", "manual", "undo"].map((id) => event(id)));
  const snapshot = h.read();
  const other = createHistory(s, () => now);
  other.collect([event("same", now - 1), event("same", now - 1, "deepseek")]);
  h.collect([event("new", now - 2)]);
  const sweep = h.markBatch(snapshot);
  assert.equal(sweep.count, 2);
  const current = createHistory(s, () => now);
  const manual = { source: "codex", id: "manual" };
  current.setSeen(manual, false);
  current.setSeen(manual, true);
  current.collect([event("undo", now)]);
  sweep.undo();
  const result = createHistory(s, () => now).read();
  assert.equal(result.length, 5);
  assert.deepEqual(result.filter((r) => r.seen).map(sessionKey), [
    sessionKey(manual),
  ]);
  assert.equal(result.find((r) => r.id === "undo")?.at, now);
  assert.equal(result.find((r) => r.id === "new")?.at, now - 2);
});
