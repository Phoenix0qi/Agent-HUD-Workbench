import test from "node:test";
import assert from "node:assert/strict";
import {
  parsePreset,
  readPreset,
  writePreset,
} from "../src/panel/workbench-preset.ts";

const example = {
  version: 1,
  sizes: { width: 690, height: 446, composer: 91 },
  chatWidth: 1038,
  filter: "unread",
  expanded: true,
  browseAll: false,
  pinsCollapsed: true,
} as const;

test("preset remembers committed dimensions and ignores private fields", () => {
  const extra = {
    ...example,
    search: "query",
    draft: "draft",
    locked: true,
    sizes: { ...example.sizes, message: "value" },
  };
  assert.deepEqual(parsePreset(JSON.stringify(extra)), example);
});
test("a malformed preset does not break the normal startup layout", () => {
  for (const raw of [
    "{",
    "[]",
    "null",
    '{"version":2}',
    '{"version":1,"sizes":[]}',
  ])
    assert.equal(parsePreset(raw), undefined);
  assert.deepEqual(
    parsePreset(
      JSON.stringify({
        ...example,
        filter: "deleted",
        chatWidth: -1,
        sizes: { chart: 65536, unknown: 789, width: 610, height: -4 },
      }),
    ),
    { ...example, filter: "all", chatWidth: 0, sizes: { width: 610 } },
  );
});
test("saving validates storage, supports overwriting and removing the startup view", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = new Map<string, string>();
  const adapter = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => store.delete(k),
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: adapter,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  assert.equal(writePreset(example), true);
  assert.deepEqual(readPreset(), example);
  assert.equal(writePreset({ ...example, filter: "dispatch" }), true);
  assert.equal(readPreset()?.filter, "dispatch");
  assert.equal(writePreset(), true);
  assert.equal(readPreset(), undefined);
  adapter.setItem = () => {};
  assert.equal(writePreset(example), false);
  adapter.setItem = () => {
    throw new Error("full");
  };
  assert.equal(writePreset(example), false);
});
