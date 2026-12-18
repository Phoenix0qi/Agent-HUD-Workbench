import assert from "node:assert/strict";
import test from "node:test";
import type {
  IslandEvent,
  Session,
  SessionsResponse,
} from "@agent-hud/protocol";
import {
  projectReceipts,
  startProjectRead,
} from "../src/panel/project-read.ts";
import { createHistory, type Receipt } from "../src/panel/reply-history.ts";

const row = (id: string, project = "/p") =>
  ({
    id,
    project,
    source: "codex",
    codexDesktopUnread: true,
    codexReadState: { unread: true, revision: "before-" + id },
  }) as Session;
const page = (items: Session[], revision = 1) =>
  ({ items, revision, total: items.length }) as SessionsResponse;
const event = (id: string, source = "codex") =>
  ({
    source,
    sessionId: id,
    kind: "completion",
    at: new Date().toISOString(),
  }) as IslandEvent;
const live = (...codexDesktopUnreadIds: string[]) => ({
  mode: "live" as const,
  sessions: [] as Session[],
  codexDesktopUnreadIds,
});
const fail = () => assert.fail("unexpected failure");
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

test("undo within six seconds cancels all native requests and restores local receipts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const history = createHistory();
  const view = live("one");
  history.collect([event("one", "claude")], [], view.codexDesktopUnreadIds);
  const before = history.read();
  const targets = await projectReceipts(
    "/p",
    before,
    async () => page([row("one"), { ...row("one"), source: "claude" }]),
    view,
  );
  let calls = 0;
  let finished = 0;
  const action = startProjectRead(
    history,
    targets,
    view,
    async () => {
      calls++;
      return assert.fail("undone write");
    },
    fail,
    () => finished++,
  );
  assert.equal(action.count, 2);
  assert.equal(action.deferred, true);
  assert.equal(history.read().find((r) => r.source === "claude")?.seen, true);
  assert.equal(history.read().find((r) => r.source === "codex")?.seen, false);
  t.mock.timers.tick(5999);
  action.undo();
  action.undo();
  t.mock.timers.tick(10_000);
  await pause();
  assert.equal(calls, 0);
  assert.equal(finished, 1);
  assert.deepEqual(history.read(), before);
});

test("submit one receipt at a time with the original revision and leave dots until the sidebar catches up", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const history = createHistory();
  const view = live("one", "two", "new", "other", "read");
  history.collect([], [], view.codexDesktopUnreadIds);
  const targets = await projectReceipts(
    "/p",
    [...history.read(), ...history.read()],
    async (query) => {
      assert.equal(query.projectPreviewLimit, 5);
      return page([
        row("one"),
        row("two"),
        row("new"),
        row("other", "/other"),
        row("read"),
      ]);
    },
    view,
  );
  const calls: unknown[][] = [];
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => (resume = resolve));
  let finished = 0;
  const action = startProjectRead(
    history,
    targets,
    view,
    async (id, read, revision) => {
      calls.push([id, read, revision]);
      if (id === "one") await paused;
      return { previousRevision: revision!, revision: "next", unread: false };
    },
    fail,
    () => finished++,
  );
  assert.equal(action.count, 4);
  t.mock.timers.tick(5999);
  await pause();
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await pause();
  assert.deepEqual(calls, [["one", true, "before-one"]]);
  history.collect(
    [event("new")],
    [],
    ["one", "two", "new", "other"],
    view.codexDesktopUnreadIds,
  );
  resume();
  await pause();
  assert.equal(finished, 1);
  assert.deepEqual(calls, [
    ["one", true, "before-one"],
    ["two", true, "before-two"],
  ]);
  for (const id of ["one", "two"]) {
    const receipt = history.read().find((r) => r.id === id);
    assert.equal(receipt?.seen, false);
    assert.equal(receipt?.pendingRead, true);
  }
  const pending = await projectReceipts(
    "/p",
    history.read(),
    async (query) => {
      assert.deepEqual(query.unreadSessions?.map((r) => r.id).sort(), [
        "new",
        "other",
      ]);
      return page([row("new"), row("other", "/other")]);
    },
    view,
  );
  assert.deepEqual(
    pending.desktop.map((t) => t.session.id),
    ["new"],
  );
  history.collect([], [], ["new", "other"], view.codexDesktopUnreadIds);
  assert.deepEqual(
    history
      .read()
      .filter((r) => !r.seen)
      .map((r) => r.id)
      .sort(),
    ["new", "other"],
  );
});

test("skip missing or ambiguous receipts and never promote demo, CLI or legacy marks", async () => {
  const view = live("dup", "no-revision", "cleared", "changed", "later");
  view.sessions.push({
    ...row("changed"),
    codexReadState: { unread: true, revision: "older" },
  });
  const candidates: Receipt[] = [...view.codexDesktopUnreadIds, "cli"].map(
    (id) => ({ source: "codex", id, at: 0, seen: false }),
  );
  const query = async () =>
    page([
      row("dup"),
      row("dup", "/other"),
      { ...row("no-revision"), codexReadState: undefined },
      { ...row("cleared"), codexDesktopUnread: false },
      row("changed"),
      {
        ...row("later"),
        lastMessageAt: new Date(Date.now() + 60_000).toISOString(),
      },
      { ...row("cli"), codexDesktopUnread: undefined },
    ]);
  const targets = await projectReceipts("/p", candidates, query, view);
  assert.equal(targets.skipped, true);
  assert.deepEqual(targets.desktop, []);
  assert.deepEqual(targets.local, [candidates.at(-1)]);
  for (const context of [undefined, { ...view, mode: "demo" as const }]) {
    const legacy = await projectReceipts("/p", candidates, query, context);
    assert.deepEqual(legacy.desktop, []);
    assert.deepEqual(legacy.local, candidates);
  }
});

test("a stale native revision is not retried and does not block the next thread", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const history = createHistory();
  const view = live("conflict", "safe");
  history.collect([], [], view.codexDesktopUnreadIds);
  const targets = await projectReceipts(
    "/p",
    history.read(),
    async () => page([row("conflict"), row("safe")]),
    view,
  );
  const calls: string[] = [];
  let failures = 0;
  let finished = 0;
  startProjectRead(
    history,
    targets,
    view,
    async (id, _read, revision) => {
      calls.push(id);
      if (id === "conflict") throw new Error("new reply");
      return { previousRevision: revision!, revision: "next", unread: false };
    },
    () => failures++,
    () => finished++,
  );
  t.mock.timers.tick(6000);
  await pause();
  assert.deepEqual(calls, ["conflict", "safe"]);
  assert.equal(failures, 1);
  assert.equal(finished, 1);
  const conflict = history.read().find((r) => r.id === "conflict");
  assert.equal(conflict?.seen, false);
  assert.equal(conflict?.pendingRead, undefined);
});

test("large unread sets use the complete index and reject a changed revision between pages", async () => {
  const ids = Array.from({ length: 530 }, (_, i) => String(i));
  const view = live(...ids);
  const history = createHistory();
  history.collect([], [], ids);
  for (const changed of [false, true]) {
    let requests = 0;
    const job = projectReceipts(
      "/p",
      history.read(),
      async (query) => {
        requests++;
        assert.equal(query.unreadSessions?.length, requests === 1 ? 512 : 18);
        return page(
          query.unreadSessions!.map(({ id }) => row(id)),
          changed ? requests : 1,
        );
      },
      view,
    );
    if (changed) await assert.rejects(job);
    else assert.equal((await job).desktop.length, 530);
    assert.equal(requests, 2);
  }
});
