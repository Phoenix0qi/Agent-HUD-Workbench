import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getScreenHUDConfig,
  parseHUDConfigStore,
  updateScreenHUDConfig,
} from "../src/lib/hud-config-store.ts";

const screen = { id: "main", monitorIndex: 0, hasNotch: false };
const second = { ...screen, id: "second", monitorIndex: 1 };
const saved = {
  version: 3 as const,
  global: {},
  screens: { main: { panelWidth: 600 } },
};

test("resizing a conversation persists separately from the overview and other screens", () => {
  assert.equal(getScreenHUDConfig(saved, screen).chatWindowWidth, 0);
  const updated = updateScreenHUDConfig(saved, screen.id, {
    chatWindowWidth: 1024,
  });
  const restored = parseHUDConfigStore(JSON.parse(JSON.stringify(updated)))!;
  assert.equal(getScreenHUDConfig(restored, screen).chatWindowWidth, 1024);
  assert.equal(getScreenHUDConfig(restored, screen).panelWidth, 600);
  assert.equal(getScreenHUDConfig(restored, second).chatWindowWidth, 0);
});

test("invalid saved conversation widths fall back to automatic sizing", () => {
  for (const width of [-1, 700.5, "900", null]) {
    const restored = parseHUDConfigStore({
      ...saved,
      screens: { main: { chatWindowWidth: width } },
    })!;
    assert.equal(getScreenHUDConfig(restored, screen).chatWindowWidth, 0);
  }
});
