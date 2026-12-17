import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "@agent-hud/protocol";
import { sessionKey } from "../src/panel/session-pins.ts";
import { sessionProjectGroups } from "../src/panel/session-project-groups.ts";
import {
  projectSessionPage,
  separateGlobalPins,
} from "../src/panel/session-project-page.ts";
import { PROJECT_PAGE_SIZE } from "../src/panel/session-project-preferences.ts";

function session(id: string, source = "codex") {
  return { id, source, project: "demo" } as Session;
}
function rank(...rows: Session[]) {
  return new Map(rows.map((row, i) => [sessionKey(row), i]));
}
const preview = { limit: 1, extra: 0, collapsed: false };

test("one slot shows a deep local pin instead of an extra ordinary row", () => {
  const first = session("a"),
    deep = session("z");
  const [group] = sessionProjectGroups([first, deep], "", { demo: 85 });
  assert.deepEqual(projectSessionPage(group, rank(deep), preview), {
    rows: [deep],
    more: PROJECT_PAGE_SIZE,
  });
  assert.deepEqual(projectSessionPage(group, rank(), preview).rows, [first]);
  assert.deepEqual(
    projectSessionPage(group, rank(deep), {
      ...preview,
      limit: 2,
    }).rows,
    [deep, first],
  );
});

test("local-only projects can reveal all pins, fold and return to one", () => {
  const pins = Array.from({ length: PROJECT_PAGE_SIZE + 3 }, (_, i) =>
    session(String(i)),
  );
  const [group] = sessionProjectGroups(pins, "");
  const ordered = rank(...pins);
  const first = projectSessionPage(group, ordered, preview);
  assert.deepEqual(first, { rows: [pins[0]], more: PROJECT_PAGE_SIZE });
  const next = { ...preview, extra: first.more };
  assert.deepEqual(projectSessionPage(group, ordered, next), {
    rows: pins.slice(0, 1 + PROJECT_PAGE_SIZE),
    more: 2,
  });
  assert.deepEqual(
    projectSessionPage(group, ordered, { ...next, collapsed: true }).rows,
    [],
  );
  assert.deepEqual(
    projectSessionPage(group, ordered, { ...next, extra: next.extra + 2 }),
    {
      rows: pins,
      more: 0,
    },
  );
  assert.deepEqual(projectSessionPage(group, ordered, preview), first);
});

test("global and local pins never duplicate, and filters show all loaded matches", () => {
  const global = session("b"),
    other = session("b", "deepseek"),
    local = session("z");
  const all = sessionProjectGroups([global, other, local], "");
  const {
    groups: [group],
    pinned,
  } = separateGlobalPins(all, [global]);
  assert.deepEqual(pinned, [
    { session: global, project: "demo", key: all[0].key },
  ]);
  assert.equal(group.globalPins, 1);
  assert.equal(group.count, 2);
  const ordered = rank(global, local);
  assert.deepEqual(projectSessionPage(group, ordered, preview), {
    rows: [local],
    more: 1,
  });
  assert.deepEqual(projectSessionPage(group, ordered).rows, [local, other]);
  assert.deepEqual(projectSessionPage(all[0], ordered, preview).rows, [global]);
  const empty = separateGlobalPins(all, [global, local, other]).groups[0];
  assert.equal(empty.count, 0);
  assert.equal(empty.globalPins, 3);
  assert.deepEqual(projectSessionPage(empty, ordered, preview), {
    rows: [],
    more: 0,
  });
});
