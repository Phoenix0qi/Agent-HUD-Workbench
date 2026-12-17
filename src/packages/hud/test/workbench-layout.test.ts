import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readSizes,
  draggedSize,
  clampSize,
} from "../src/panel/workbench-layout.ts";

test("a centred or edge-clamped grip follows the pointer across the transition, on both sides", () => {
  for (let center = 0; center <= 1000; center += 10) {
    const room = Math.min(center, 1000 - center);
    const grip = (size: number) => {
      const start = Math.min(1000 - size, Math.max(0, center - size / 2));
      return center > 500 ? start : start + size;
    };
    for (let from = 300; from <= 1000; from += 50) {
      for (let to = 300; to <= 1000; to += 50) {
        const movement = (grip(to) - grip(from)) * (center > 500 ? -1 : 1);
        assert.equal(draggedSize(from, movement, room), to);
      }
    }
  }
  assert.equal(draggedSize(450, -22), 428);
  assert.equal(clampSize(500, 360, 260), 260);
});
test("saved sizes ignore malformed or unrecognised fields", () => {
  assert.deepEqual(readSizes("not json"), {});
  assert.deepEqual(
    readSizes(
      '{"height":640,"width":-5,"columns":2.4,"quota":"400","other":32,"stack":65536}',
    ),
    { height: 640 },
  );
});
test("only committed sizes persist and both reset paths restore automatic sizing", async (t) => {
  const store = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const path = "../src/panel/workbench-layout.ts";
  const m = await import(path + "?isolated");
  m.previewSize("height", 720);
  assert.equal(store.size, 0);
  m.setSize("height", 720);
  m.previewSize("height", 810);
  m.cancelSize("height");
  m.setSize("width", 450);
  m.setSize("width");
  assert.deepEqual([...store.values()].map(readSizes), [{ height: 720 }]);
  m.resetSizes();
  assert.equal(store.size, 0);
});
