import test from "node:test";
import assert from "node:assert/strict";
import { sessionProjectGroups } from "../src/panel/session-project-groups.ts";
import { chooseStart, matchFolder } from "../src/panel/project-destination.ts";
import { goalKind } from "../src/panel/goal-intent.ts";
import {
  openProjectSession,
  getInlineSessionSelection,
  closeInlineSession,
  chatDraftKey,
  setDraftText,
  submitDraft,
} from "../src/panel/inline-session-state.ts";

const root = "E:\\";
const catalog = [
  { root, label: "E盘迁移清理", source: "codex", updatedAtMs: 101 },
  {
    root: "D:\\Projects\\日报",
    label: "个人助手日报APP",
    source: "codex",
    updatedAtMs: 99,
  },
];
const codex = {
  client: "codex",
  folders: ["D:\\Other", root, catalog[1].root],
  withoutFolder: true,
};
const deep = {
  client: "deepseek",
  folders: [catalog[1].root],
  withoutFolder: false,
};
test("a registered project needs no matching session or token event", () => {
  const groups = sessionProjectGroups(
    [],
    "None",
    {},
    {},
    undefined,
    [],
    catalog,
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.path, g.count, g.sessions.length]),
    catalog.map((c) => [c.label, c.root, 0, 0]),
  );
  assert.equal(sessionProjectGroups([], "None").length, 0);
});
test("registration overrides inferred labels without a duplicate row or count", () => {
  const row = {
    source: "codex",
    id: "no-reply",
    project: "d:/projects/日报/",
    tokens: 0,
    projectLabel: "old",
  };
  const groups = sessionProjectGroups(
    [row, row] as never[],
    "None",
    {},
    {},
    undefined,
    [],
    catalog,
  );
  assert.equal(groups.length, 2);
  const current = groups.find((g) => g.count)!;
  assert.equal(current.label, catalog[1].label);
  assert.equal(current.path, catalog[1].root);
  assert.equal(current.count, 1);
});
test("an unloaded group with known sessions isn't presented as empty", () => {
  const groups = sessionProjectGroups(
    [],
    "None",
    { "e:/": 1 },
    {},
    undefined,
    [],
    catalog,
  );
  assert.deepEqual(
    groups.map((g) => g.label),
    [catalog[1].label],
  );
});
test("remember exact folder, not a normalized key or the first recent folder", () => {
  openProjectSession(root, "迁移", "codex");
  assert.deepEqual(getInlineSessionSelection(), {
    kind: "new",
    folder: root,
    label: "迁移",
    preferredClient: "codex",
  });
  closeInlineSession();
  assert.equal(getInlineSessionSelection(), null);
  assert.equal(matchFolder(codex, "e:/"), root);
  assert.deepEqual(chooseStart([deep, codex], root, "deepseek", true), {
    client: "codex",
    folder: root,
  });
  assert.deepEqual(
    chooseStart([deep, codex], "D:/PROJECTS/日报/", "deepseek"),
    { client: "deepseek", folder: catalog[1].root },
  );
  assert.deepEqual(chooseStart([codex], "D:\\Missing"), {
    client: "codex",
    folder: "D:\\Missing",
  });
  assert.equal(matchFolder(codex, "D:\\Missing"), undefined);
  assert.equal(chooseStart([codex], "__unassigned__").folder, "");
});
test("changing the chosen project cannot redirect its draft", async () => {
  const first = { kind: "new" as const, client: "codex", folder: root };
  const second = { ...first, folder: catalog[1].root };
  setDraftText(chatDraftKey(first), "first");
  setDraftText(chatDraftKey(second), "second");
  const calls: unknown[] = [];
  for (const target of [second, first])
    await submitDraft(target, async (to, text) => {
      calls.push([to, text]);
      return { state: "started" };
    });
  assert.deepEqual(calls, [
    [second, "second"],
    [first, "first"],
  ]);
});
test("recognize only a standalone goal command on an existing Codex thread", () => {
  assert.equal(goalKind(" /goal \n 整理目录", false, "codex"), "set");
  assert.equal(goalKind("/goal  ", false, "codex"), "missing");
  assert.equal(goalKind("/goal x", true, "codex"), "unsupported");
  assert.equal(goalKind("/goal x", false, "deepseek"), "unsupported");
  assert.equal(goalKind("谈谈 /goal", false, "codex"), undefined);
  assert.equal(goalKind("/goalposts", false, "codex"), undefined);
});
