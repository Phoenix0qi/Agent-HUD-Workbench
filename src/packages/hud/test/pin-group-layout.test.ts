import assert from "node:assert/strict";
import { test } from "node:test";
import { pinGroupRange } from "../src/panel/pin-group-layout.ts";
import { parsePreset, readSizes } from "../src/panel/workbench-preset.ts";

test("pin sections remember gaps independently as the content changes", () => {
  const global = pinGroupRange("globalPins", 120, {});
  const projects = pinGroupRange("pinnedProjects", 160, {});
  assert.equal(global.height, 120);
  assert.equal(projects.height, 160);
  const sizes = readSizes(
    JSON.stringify({
      ...global.basis,
      globalPins: 155,
      ...projects.basis,
      pinnedProjects: 214,
    }),
  );
  assert.equal(pinGroupRange("globalPins", 80, sizes).height, 105);
  assert.equal(pinGroupRange("pinnedProjects", 240, sizes).height, 284);
  assert.deepEqual(
    parsePreset(JSON.stringify({ version: 1, sizes }))?.sizes,
    sizes,
  );
});

test("a shortened section scrolls, folds tight and recovers its height on expansion", () => {
  for (const part of ["globalPins", "pinnedProjects"] as const) {
    const { basis } = pinGroupRange(part, 260, {});
    const sizes = { ...basis, [part]: 110 };
    assert.equal(pinGroupRange(part, 260, sizes).value, 110);
    assert.equal(pinGroupRange(part, 24, sizes).height, 24);
    assert.equal(pinGroupRange(part, 280, sizes).value, 110);
    assert.equal(pinGroupRange(part, 190, { ...sizes, [part]: 1 }).height, 62);
    assert.equal(
      pinGroupRange(part, 190, { ...sizes, [part]: 32768 }).height,
      318,
    );
  }
});

test("tight spacing leaves all rows visible before shortening the viewport", () => {
  const initial = pinGroupRange("globalPins", 84, {});
  for (let pixels = 0; pixels <= 6; pixels++) {
    const sizes = { ...initial.basis, globalPins: initial.value - pixels };
    for (const rows of [24, 84, 176]) {
      const range = pinGroupRange("globalPins", rows, sizes);
      assert.equal(range.height, rows);
      assert.equal(range.gap, 10 - pixels);
      assert.equal(range.value, range.height + range.gap);
    }
  }
});
