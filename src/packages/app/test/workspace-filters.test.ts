import { test } from "node:test";
import assert from "node:assert/strict";
import type { Session } from "@agent-hud/protocol";
import {
  currentSessionRows,
  sameListFilter,
  workspaceDepth,
  type SessionPage,
} from "../src/lib/session-pages.ts";
import { sessionHelp, sessionWhere } from "../src/lib/sessions.ts";
import {
  initialWorkspaceFilters,
  projectOption,
  unassigned,
  workspaceQuery,
  workspaceMatches,
  workspaceRows,
  workspaceStates,
  workspaceTotals,
} from "../src/sessions/workspace-filters.ts";

test("workspace and records prefer the newest placement without mutating filters", () => {
  const before = {
    id: "a",
    source: "codex",
    title: "出纳",
    model: "gpt",
    project: "D:/前",
    cwd: "D:/前",
    updatedAt: "2026-01-10T20:00:00Z",
  } as Session;
  const after = { ...before, project: "D:/后", projectLabel: "财务" };
  const snapshot = { sessions: [before], sessionsRevision: 8 };
  const page = { items: [after], revision: 9 };
  assert.equal(currentSessionRows(snapshot, page)[0], after);
  assert.equal(
    currentSessionRows(
      { sessions: [after], sessionsRevision: 10 },
      { items: [before], revision: 9 },
    )[0],
    after,
  );
  assert.deepEqual(snapshot.sessions, [before]);
  assert.deepEqual(page.items, [after]);
  assert.deepEqual(sessionWhere(after, "Codex"), ["gpt", "财务", "Codex"]);
  assert.match(sessionHelp(after, "Codex"), /财务\nD:\/后\ncwd · D:\/前/);
});

test("project pins request matching sessions beyond page one without reordering all projects", () => {
  const rows = [
    { source: "codex", id: "same" },
    { source: "claude", id: "same" },
    { source: "codex", id: "other" },
    { source: "codex", id: "old" },
  ];
  const pins = [rows[3], { source: "claude", id: "missing" }, rows[1]];
  assert.deepEqual(
    workspaceQuery(initialWorkspaceFilters, pins),
    workspaceQuery(initialWorkspaceFilters),
  );
  assert.equal(workspaceRows(rows, "", pins), rows);
  const filters = {
    ...initialWorkspaceFilters,
    project: "/test",
    state: "waiting" as const,
    search: "notes",
  };
  const query = workspaceQuery(filters, pins);
  assert.deepEqual(query.pinnedSessions, pins);
  assert.deepEqual(workspaceRows(rows, filters.project, pins), [
    rows[3],
    rows[1],
    rows[0],
    rows[2],
  ]);
  const key = JSON.stringify(query);
  const stateCounts = { all: 235, waiting: 3, running: 4 };
  assert.equal(workspaceMatches(filters, key), true);
  assert.equal(workspaceMatches({ ...filters, state: "running" }, key), false);
  assert.deepEqual(
    workspaceTotals({ ...filters, state: "all" }, { key, stateCounts }),
    stateCounts,
  );
  assert.equal(
    workspaceTotals({ ...filters, project: "/test2" }, { key, stateCounts }),
    undefined,
  );
});

test("the workspace sends status, project and trimmed search to the full index", () => {
  const base = { scope: "all", rootsOnly: true };
  assert.deepEqual(workspaceQuery(initialWorkspaceFilters), base);
  assert.deepEqual(
    workspaceQuery({ ...initialWorkspaceFilters, search: "   " }),
    base,
  );
  for (const state of workspaceStates) {
    assert.deepEqual(
      workspaceQuery({ state, project: "D:/示例/项目", search: "  合同  " }),
      {
        ...base,
        project: "D:/示例/项目",
        search: "合同",
        ...(state === "all" ? {} : { state }),
      },
    );
  }
});

test("all four counts include other pages and stay correct when switching states", () => {
  const filters = {
    ...initialWorkspaceFilters,
    project: "/alpha",
    search: "计划",
  };
  const stateCounts = { all: 8543, waiting: 0, running: 250, unread: 6 };
  for (const state of workspaceStates) {
    const key = JSON.stringify(workspaceQuery({ ...filters, state }));
    const page = { key, stateCounts };
    for (const target of workspaceStates)
      assert.deepEqual(
        workspaceTotals({ ...filters, state: target }, page),
        stateCounts,
      );
    assert.equal(
      workspaceTotals({ ...filters, project: "/beta" }, page),
      undefined,
    );
    assert.equal(workspaceTotals({ ...filters, search: "" }, page), undefined);
    assert.equal(workspaceTotals(filters, { key }), undefined);
  }
  assert.equal(workspaceTotals(filters, null), undefined);
});

test("unassigned is distinct from all projects and unread markers preserve the loaded depth", () => {
  const filters = { project: unassigned, state: "unread" as const, search: "" };
  const markers = [
    { source: "codex", id: "same" },
    { source: "claude", id: "same" },
  ];
  const query = workspaceQuery(filters, [], markers);
  assert.deepEqual(query, {
    scope: "all",
    rootsOnly: true,
    project: null,
    unreadSessions: markers,
    state: "unread",
  });
  const key = JSON.stringify(query);
  const page = { key, depth: 400 } as SessionPage;
  const changed = workspaceQuery(filters, [], [markers[0]]);
  const other = workspaceQuery({ ...filters, project: "" }, [], markers);
  assert.equal(workspaceMatches(filters, key), true);
  assert.equal(workspaceMatches({ ...filters, project: "" }, key), false);
  assert.equal(sameListFilter(key, JSON.stringify(changed)), true);
  assert.equal(sameListFilter(key, JSON.stringify(other)), false);
  assert.equal(workspaceDepth(page, changed), 400);
  assert.equal(workspaceDepth(page, other), 100);
});

test("project names use current labels and show only nonzero activity", () => {
  const page = {
    projectLabels: { "D:/old": "账簿" },
    projectActivity: {
      "D:/old": { running: 3, unread: 1 },
      unassigned: { running: 0, unread: 2 },
    },
  };
  const t = (key: string) => key;
  assert.equal(
    projectOption("D:/old", "old", page, t),
    "账簿 · Running 3 · Unread 1",
  );
  assert.equal(projectOption(null, "", page, t), "Unassigned · Unread 2");
  assert.equal(projectOption("D:/new", "new", page, t), "new");
});
