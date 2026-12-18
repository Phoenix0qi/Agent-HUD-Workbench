import assert from "node:assert/strict";
import test from "node:test";
import type { IslandEvent, Session } from "@agent-hud/protocol";
import {
  createHistory,
  reviewUnread,
  type CodexReadWriter,
} from "../src/panel/reply-history.ts";

const now = Date.parse("2026-12-18T01:00:00Z");
const session = (revision = "before", unread = false, id = "thread") =>
  ({
    source: "codex",
    id,
    title: "PRIVATE",
    codexReadState: { revision, unread },
    replySeen: true,
  }) as Session;
const chat = session();
const live = { mode: "live" as const, sessions: [chat] };
const event = (at: number) =>
  ({
    source: chat.source,
    sessionId: chat.id,
    kind: "completion",
    at: new Date(at).toISOString(),
  }) as IslandEvent;
const ok = (revision: string, previousRevision: string, unread = true) => ({
  revision,
  previousRevision,
  unread,
});
const unexpected = () => assert.fail("Unexpected sync failure");
function deferred() {
  let resolve!: (value: ReturnType<typeof ok>) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<ReturnType<typeof ok>>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function storage() {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key: (i) => [...entries.keys()][i] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
    clear: () => entries.clear(),
  } as Storage;
}

test("one manual click writes once, persists the receipt and waits for a newer Codex read", async () => {
  const disk = storage();
  const history = createHistory(disk, () => now);
  const calls: Parameters<CodexReadWriter>[] = [];
  const actions = history.manualActions(
    live,
    async (...args) => {
      calls.push(args);
      return ok("written", "before");
    },
    unexpected,
  );
  const click = actions(chat);
  await Promise.all([click(), click()]);
  assert.deepEqual(calls, [["thread", false, "before"]]);
  assert.doesNotMatch(disk.getItem(disk.key(0)!)!, /PRIVATE/);
  const mirror = createHistory(disk, () => now + 1);
  assert.deepEqual(mirror.read(), history.read());
  for (const snapshot of [
    [chat],
    [session("written")],
    [session("different", true)],
    [session("read"), session("read")],
    [{ ...session("read"), source: "claude" }],
    [{ ...session("read"), codexReadState: undefined }],
    [session("read", false, "other")],
  ]) {
    mirror.collect([], snapshot);
    assert.equal(mirror.read()[0].seen, false);
  }
  mirror.collect([], [session("read")]);
  assert.equal(mirror.read()[0].seen, true);
  history.sync(null);
  assert.equal(history.read()[0].seen, true);
  assert.equal(calls.length, 1);
});

test("opening an unread reply acknowledges exactly that receipt once and cannot toggle it back", async () => {
  const history = createHistory(storage(), () => now);
  const calls: Parameters<CodexReadWriter>[] = [];
  const row = session("published", true);
  const manual = history.manualActions(
    { ...live, sessions: [row] },
    async (...args) => {
      calls.push(args);
      return ok("read", "published", false);
    },
    unexpected,
  );
  await reviewUnread(manual, row);
  history.collect([event(now)]);
  const receipt = history.read()[0];
  await reviewUnread(manual, session("different", true, "other"), receipt);
  await Promise.all([
    reviewUnread(manual, row, receipt),
    reviewUnread(manual, row, receipt),
  ]);
  await reviewUnread(manual, row, history.read()[0]);
  assert.deepEqual(calls, [["thread", true, "published"]]);
  assert.equal(history.read()[0].seen, true);
  assert.equal(history.read()[0].codex?.revision, "read");
});

test("opening a newly flagged row waits for the flag's acknowledgement", async () => {
  const history = createHistory(storage(), () => now);
  const calls: Parameters<CodexReadWriter>[] = [];
  const first = deferred();
  const manual = history.manualActions(
    live,
    async (...args) => {
      calls.push(args);
      return args[1] ? ok("read", "flagged", false) : first.promise;
    },
    unexpected,
  );
  const flag = manual(chat)();
  await Promise.resolve();
  const review = reviewUnread(manual, chat, history.read()[0]);
  assert.equal(history.read()[0].seen, true);
  assert.equal(calls.length, 1);
  first.resolve(ok("flagged", "before"));
  await Promise.all([flag, review]);
  assert.deepEqual(calls, [
    ["thread", false, "before"],
    ["thread", true, "flagged"],
  ]);
  assert.equal(history.read()[0].codex?.revision, "read");
});

test("old reminders and late read acknowledgements cannot consume newer replies or flags", async () => {
  const history = createHistory(storage(), () => now);
  const pending = deferred();
  let writes = 0;
  const manual = history.manualActions(
    live,
    async () => {
      writes++;
      return pending.promise;
    },
    unexpected,
  );
  history.setSeen(chat, false);
  await reviewUnread(manual, chat, history.read()[0], now - 1);
  assert.equal(history.read()[0].seen, false);
  history.collect([event(now + 1)]);
  const old = history.read()[0];
  await reviewUnread(manual, chat, old, now);
  history.collect([event(now + 2)]);
  await reviewUnread(manual, chat, old);
  assert.equal(writes, 0);
  const review = reviewUnread(manual, chat, history.read()[0], now + 2);
  await Promise.resolve();
  assert.equal(writes, 1);
  history.collect([event(now + 3)]);
  pending.resolve(ok("read", "before", false));
  await review;
  assert.equal(history.read()[0].seen, false);
  assert.equal(history.read()[0].codex, undefined);
});

test("demo, non-Codex, bulk review, undo and storage replay never write", async () => {
  const disk = storage();
  const history = createHistory(disk, () => now);
  const forbidden = async () => assert.fail("native write");
  await history.manualActions(
    { ...live, mode: "demo" },
    forbidden,
    unexpected,
  )(chat)();
  await history.manualActions(
    live,
    forbidden,
    unexpected,
  )({ ...chat, source: "claude" })();
  history.markBatch(history.read()).undo();
  history.sync(null);
  history.collect([], [session("seen")]);
  assert.equal(history.read().length, 2);
  assert.ok(history.read().every((r) => !r.seen && !r.codex));
  await reviewUnread(
    history.manualActions({ ...live, mode: "demo" }, forbidden, unexpected),
    chat,
    history.read().find((r) => r.source === "codex"),
  );
  assert.equal(history.read().find((r) => r.source === "codex")?.seen, true);
  history.collect([event(now + 10)]);
  history.sync(null);
  assert.equal(history.read()[0].seen, false);
});

test("failure or mismatched receipt preserves the local mark and reports one failure", async () => {
  for (const write of [
    undefined,
    async () => {
      throw new Error("not available");
    },
    async () => ok("after", "before", false),
    async () => ok("", "before"),
  ]) {
    const history = createHistory(storage(), () => now);
    let failed = 0;
    const mark = history.manualActions(live, write, () => failed++);
    await mark(chat)();
    history.collect([], [session("later-read")]);
    assert.equal(failed, 1);
    assert.equal(history.read()[0].seen, false);
    assert.equal(history.read()[0].codex, undefined);
  }
});

test("several clicks before the next snapshot do not let that snapshot clear the last flag", async () => {
  const disk = storage();
  const history = createHistory(disk, () => now);
  const revisions: Array<string | undefined> = [];
  const actions = history.manualActions(
    live,
    async (_id, read, expected) => {
      revisions.push(expected);
      return ok("written-" + revisions.length, expected!, !read);
    },
    unexpected,
  );
  const first = actions(chat)();
  const menuWhilePending = actions(chat, history.read()[0]);
  await first;
  await menuWhilePending();
  await actions(chat, history.read()[0])();
  assert.deepEqual(revisions, ["before", "written-1", "written-2"]);
  const mirror = createHistory(disk, () => now + 2);
  mirror.collect([], [chat]);
  assert.equal(mirror.read()[0].seen, false);
  mirror.collect([], [session("written-2")]);
  assert.equal(mirror.read()[0].seen, false);
  mirror.collect([], [session("new-native-read")]);
  assert.equal(mirror.read()[0].seen, true);
});

test("duplicate thread identities keep the mark local, while an unlisted row uses its own revision", async () => {
  const history = createHistory(storage(), () => now);
  const expected: Array<string | undefined> = [];
  const write: CodexReadWriter = async (_id, read, revision) => {
    expected.push(revision);
    return ok("new", revision!, !read);
  };
  let failures = 0;
  const duplicate = history.manualActions(
    { ...live, sessions: [chat, chat] },
    write,
    () => failures++,
  );
  await duplicate(chat)();
  assert.equal(failures, 1);
  assert.deepEqual(expected, []);
  assert.equal(history.read()[0].seen, false);
  await history.manualActions(
    { ...live, sessions: [] },
    write,
    unexpected,
  )(chat, history.read()[0])();
  assert.deepEqual(expected, ["before"]);
  assert.equal(history.read()[0].seen, true);
});

test("rapid toggles are serialized per thread, with other threads independent", async () => {
  const history = createHistory(storage(), () => now);
  const calls: Parameters<CodexReadWriter>[] = [];
  const first = deferred();
  const actions = history.manualActions(
    live,
    async (...args) => {
      calls.push(args);
      if (calls.length === 1) return first.promise;
      return ok("final", args[2]!, !args[1]);
    },
    unexpected,
  );
  const unread = actions(chat)();
  await Promise.resolve();
  const read = actions(chat, history.read()[0])();
  await actions(session("other-start", false, "other"))();
  assert.deepEqual(calls, [
    ["thread", false, "before"],
    ["other", false, "other-start"],
  ]);
  first.resolve(ok("ack", "before"));
  await Promise.all([unread, read]);
  assert.deepEqual(calls.at(-1), ["thread", true, "ack"]);
  const row = history.read().find((r) => r.id === chat.id)!;
  assert.ok(row.seen);
  assert.equal(row.codex?.revision, "final");
});

test("an old menu, another window's newer action, and a newer reply supersede late results", async () => {
  for (const cause of ["another window", "completion", "superseded error"]) {
    const disk = storage();
    const history = createHistory(disk, () => now);
    let calls = 0;
    const first = deferred();
    const actions = history.manualActions(
      live,
      () => {
        calls++;
        return first.promise;
      },
      unexpected,
    );
    const stale = actions(chat);
    const pending = actions(chat)();
    await Promise.resolve();
    if (cause === "another window") {
      createHistory(disk, () => now + 10).setSeen(chat, true);
    } else {
      history.collect([event(now + 10)]);
    }
    if (cause === "superseded error") first.reject(new Error("stale"));
    else first.resolve(ok("ack", "before"));
    await pending;
    await stale();
    history.sync(null);
    assert.equal(calls, 1);
    assert.equal(history.read()[0].codex, undefined);
    assert.equal(history.read()[0].seen, cause === "another window");
  }
});
