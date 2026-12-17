import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "@agent-hud/protocol";
import { projectAgentIndex } from "../src/panel/project-agents.ts";
import { sessionSearchFilters } from "../src/panel/session-filters.ts";
import { sessionProjectGroups } from "../src/panel/session-project-groups.ts";

test("typing searches all history by default without changing the configured browsing period", () => {
  for (const scope of ["active", "recent", "month"] as const) {
    assert.deepEqual(sessionSearchFilters(scope, "  ", true, null), { scope });
    assert.deepEqual(sessionSearchFilters(scope, " Agent HUD ", true, null), {
      scope: "all",
      search: "Agent HUD",
    });
    assert.deepEqual(sessionSearchFilters(scope, "Agent HUD", false, null), {
      scope,
      search: "Agent HUD",
    });
  }
});

test("badge includes agents beyond the preview, and an agent click queries exact aliases", () => {
  const path = String.raw`\\?\D:\Project\work`;
  const aliases = [path, "d:/project/work/"];
  const rows = [1, 2, 3].map(
    (n) => ({ project: path, source: "codex", id: String(n) }) as Session,
  );
  const groups = sessionProjectGroups(rows, "Unassigned");
  const key = groups[0].key;
  const index = projectAgentIndex(groups, {
    [path]: { codex: 30, claude: 3 },
    [aliases[1]]: { codex: 1, deepseek: 2 },
  });
  assert.equal(index.size, 1);
  const result = index.get(key)!;
  assert.deepEqual(result.projects, aliases);
  assert.deepEqual(Object.fromEntries(result.counts), {
    codex: 31,
    claude: 3,
    deepseek: 2,
  });
  const focus = {
    key,
    label: "work",
    projects: result.projects,
    source: "deepseek",
  };
  assert.deepEqual(sessionSearchFilters("month", "", true, focus), {
    scope: "month",
    projects: aliases,
    sources: ["deepseek"],
  });
  assert.deepEqual(sessionSearchFilters("month", " test", true, focus), {
    scope: "all",
    projects: aliases,
    sources: ["deepseek"],
    search: "test",
  });
  assert.deepEqual(
    sessionSearchFilters(
      "month",
      "",
      true,
      null,
      ["codex", "deepseek"],
      [path],
    ),
    { scope: "month", projects: [path], sources: ["codex", "deepseek"] },
  );
});

test("picture and older engines derive badges from unique visible rows only", () => {
  const row = { id: "1", project: "Project 1", source: "codex" } as Session;
  const result = projectAgentIndex(
    sessionProjectGroups(
      [row, row, { ...row, source: "claude" }],
      "Unassigned",
    ),
  ).get("Project 1")!;
  assert.deepEqual(Object.fromEntries(result.counts), { codex: 1, claude: 1 });
  assert.deepEqual(result.projects, ["Project 1"]);
});
test("browsing all history can be independent of the search period", () => {
  assert.deepEqual(
    sessionSearchFilters("month", "", true, null, undefined, undefined, true),
    { scope: "all" },
  );
  assert.deepEqual(
    sessionSearchFilters(
      "month",
      "abc",
      false,
      null,
      undefined,
      undefined,
      true,
    ),
    { scope: "month", search: "abc" },
  );
});

test("client project aliases and explicitly unassigned chats take precedence over cwd", () => {
  const rows = [
    {
      id: "a",
      project: "D:/Work",
      source: "codex",
      cwd: "D:/Detached",
      projectLabel: "Workspace A",
    },
    {
      id: "b",
      project: null,
      source: "codex",
      cwd: "D:/Temp/1",
      projectless: true,
    },
    {
      id: "c",
      project: null,
      source: "codex",
      cwd: "D:/Temp/2",
      projectless: true,
    },
  ] as Session[];
  const groups = sessionProjectGroups(rows, "Unassigned");
  const none = groups.find((g) => g.key === "unassigned")!;
  assert.equal(none.sessions.length, 2);
  assert.equal(
    projectAgentIndex(groups).get("unassigned")?.counts.get("codex"),
    2,
  );
  assert.equal(groups.find((g) => g.key === "d:/work")?.label, "Workspace A");
});
