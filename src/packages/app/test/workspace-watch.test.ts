import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  Session,
  SessionsResponse,
  SessionsQuery,
} from "@agent-hud/protocol";
import {
  readWatchList,
  toggleWatch,
  watchQuery,
} from "../src/sessions/workspace-watch.ts";
import {
  readWorkspacePages,
  workspaceDepth,
  type SessionPage,
} from "../src/lib/session-pages.ts";
import { workspaceRows } from "../src/sessions/workspace-filters.ts";

const rows = Array.from(
  { length: 405 },
  (_, i) =>
    ({
      source: i % 2 ? "codex" : "deepseek",
      id: String(i >> 1),
      title: "private " + i,
    }) as Session,
);
const pairs = rows.slice(0, 4).map(({ source, id }) => ({ source, id }));
test("watches keep only four independent addresses and tolerate damaged storage", () => {
  assert.deepEqual(readWatchList("bad"), []);
  const list = readWatchList(JSON.stringify([null, {}, rows[0], ...rows]));
  assert.deepEqual(list, pairs);
  assert.equal(toggleWatch(list, rows[15]), list);
  const three = toggleWatch(list, rows[1]);
  assert.deepEqual(three, [pairs[0], pairs[2], pairs[3]]);
  assert.deepEqual(toggleWatch(three, rows[1]), [...three, pairs[1]]);
  assert.deepEqual(
    watchQuery(list, rows.slice(0, 1)).pinnedSessions,
    pairs.slice(1),
  );
  assert.equal(watchQuery(list, []).limit, 1);
});

test("watch and pin reads never page beyond the active project or leak a removed deep pin", () => {
  const before = {
    scope: "all",
    project: "A",
    pinnedSessions: [pairs[0]],
  } as SessionsQuery;
  const page = {
    key: JSON.stringify(before),
    items: rows.slice(0, 101),
    nextOffset: null,
  } as SessionPage;
  assert.equal(workspaceDepth(page, { scope: "all", project: "A" }), 100);
  assert.equal(
    workspaceDepth(
      { ...page, depth: 200 },
      { ...before, pinnedSessions: [pairs[1]] },
    ),
    200,
  );
  assert.equal(
    workspaceDepth({ ...page, depth: 300 }, { ...before, project: "B" }),
    100,
  );
  assert.equal(
    workspaceDepth({ ...page, depth: 300 }, { ...before, search: "ABC" }),
    100,
  );
  assert.deepEqual(
    workspaceRows([...rows.slice(0, 100), rows[399]], "A", [], 100),
    rows.slice(0, 100),
  );
});

test("deep workspace refresh batches in groups of 200 with one atomic result", async () => {
  const calls: number[] = [];
  const read = async ({ offset = 0, limit = 100 }: SessionsQuery) => {
    assert.ok(limit <= 200);
    calls.push(offset);
    return {
      revision: 1,
      items: rows.slice(offset, offset + limit),
      nextOffset: offset + limit < rows.length ? offset + limit : null,
    } as SessionsResponse;
  };
  const page = await readWorkspacePages({}, 500, read, () => true);
  assert.deepEqual(page?.items, rows);
  assert.deepEqual(calls, [0, 200, 400]);
  assert.equal(await readWorkspacePages({}, 500, read, () => false), undefined);
  await assert.rejects(
    readWorkspacePages(
      {},
      500,
      async (params) => ({
        ...(await read(params)),
        revision: params.offset ? 2 : 1,
      }),
      () => true,
    ),
  );
});
