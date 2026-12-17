import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "@agent-hud/protocol";
import { sessionProjectGroups } from "../src/panel/session-project-groups.ts";

function row(id: string, project: string | null, source = "codex") {
  return { id, source, project, cwd: project } as Session;
}

function timed(session: Session, minute: number) {
  return {
    ...session,
    lastMessageAt: new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString(),
  };
}

test("one project header across pages and worktrees; totals use the complete filtered index", () => {
  const first = {
    ...row("one", String.raw`\\?\D:\Work\Repo`),
    cwd: "D:/tmp/worktree",
  };
  const second = row("one", "d:/work/repo", "deepseek");
  const older = row("older", "D:/Work/Repo/");
  const groups = sessionProjectGroups(
    [
      timed(first, 5),
      timed(row("other", "/another/Repo"), 4),
      timed(second, 3),
      timed(first, 5),
      timed(older, 1),
    ],
    "Unassigned",
    {
      [first.project!]: 47,
      [second.project!]: 12,
      "/another/Repo": 5,
    },
  );
  assert.deepEqual(
    groups.map(({ label, count, sessions }) => [
      label,
      count,
      sessions.map((s) => [s.source, s.id]),
    ]),
    [
      [
        "D:\\Work\\Repo",
        59,
        [
          ["codex", "one"],
          ["deepseek", "one"],
          ["codex", "older"],
        ],
      ],
      ["/another/Repo", 5, [["codex", "other"]]],
    ],
  );
});

test("preserves distinct case-sensitive projects; resolves UNC aliases, older rows and project names", () => {
  const session = row("a", String.raw`\\?\UNC\Host\share\Project`);
  const groups = sessionProjectGroups(
    [
      session,
      row("b", "//host/share/project/"),
      row("c", "/Users/me/Case"),
      row("d", "/Users/me/case"),
      { ...row("e", null), cwd: "/older/folder" },
      row("f", null),
      row("g", "claude-project:x"),
    ].map((session, i) => timed(session, 10 - i)),
    "Unassigned",
    {},
    { "claude-project:x": "My named project" },
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.count]),
    [
      ["Project", 2],
      ["Case", 1],
      ["case", 1],
      ["folder", 1],
      ["Unassigned", 1],
      ["My named project", 1],
    ],
  );
});

test("new messages lift their session and its project; refresh or a later tool event does not", () => {
  const a = timed(row("a", "/one"), 1);
  const b = timed(row("b", "/one"), 3);
  const c = timed(row("c", "/two"), 4);
  const order = (rows: Session[]) =>
    sessionProjectGroups(rows, "Unassigned").map((g) => [
      g.key,
      g.sessions.map((s) => s.id),
    ]);
  assert.deepEqual(
    order([{ ...a, updatedAt: timed(a, 20).lastMessageAt }, b, c]),
    [
      ["/two", ["c"]],
      ["/one", ["b", "a"]],
    ],
  );
  const reply = timed(a, 5);
  const expected = [
    ["/one", ["a", "b"]],
    ["/two", ["c"]],
  ];
  assert.deepEqual(order([a, c, b, reply]), expected);
  assert.deepEqual(order([reply, c, b, a]), expected);
});

test("equal activity has stable project and session ties; older clients fall back to updatedAt", () => {
  const stamp = timed(row("old", "/b"), 15).lastMessageAt;
  const rows = [
    { ...row("z", "/b"), lastMessageAt: "unknown", updatedAt: stamp },
    timed(row("a", "/a", "deepseek"), 15),
    timed(row("c", "/a"), 15),
    timed(row("b", "/a"), 15),
    row("undated", "/none"),
  ];
  const expected = [
    ["/a", ["b", "c", "a"]],
    ["/b", ["z"]],
    ["/none", ["undated"]],
  ];
  for (const input of [rows, rows.slice().reverse()]) {
    assert.deepEqual(
      sessionProjectGroups(input, "Unassigned").map((g) => [
        g.key,
        g.sessions.map((s) => s.id),
      ]),
      expected,
    );
  }
});
