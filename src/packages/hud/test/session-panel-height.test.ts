import assert from "node:assert/strict";
import { test } from "node:test";
import {
  sessionPanelHeight,
  workbenchHeight,
  stackedListHeight,
} from "../src/scene/session-panel-height.ts";

test("an open session panel occupies its work area without covering the opposing edge", () => {
  const height = 1112;
  const strip = { x: 80, y: 0, width: 200, height: 32 };
  for (const edge of ["top", "bottom", "left", "right"] as const) {
    assert.equal(sessionPanelHeight(height, strip, edge, false), 1096);
  }
  assert.equal(sessionPanelHeight(height, strip, "top", true), 1058);
  assert.equal(
    sessionPanelHeight(height, { ...strip, y: 1080 }, "bottom", true),
    1058,
  );
  assert.equal(sessionPanelHeight(height, strip, "left", true), 1096);
});

test("stacked chat and list stay within short and tall work areas", () => {
  for (const height of [90, 160, 240, 380, 500, 1000]) {
    const available = height - 10;
    const list = stackedListHeight(height, 10);
    assert.ok(list > 0 && list < available);
    assert.ok(available - list >= Math.min(220, Math.floor(available * 0.6)));
  }
  assert.equal(stackedListHeight(1010, 10), 600);
  assert.equal(stackedListHeight(550, 10), 248);
});

test("a conversation beside the overview never changes the saved or natural work area", () => {
  assert.equal(workbenchHeight(720, 1050, undefined, false), 720);
  assert.equal(workbenchHeight(720, 1050, 314, false), 314);
  assert.equal(workbenchHeight(720, 1050, 930, false), 930);
  assert.equal(workbenchHeight(720, 695, 930, false), 695);
  assert.equal(workbenchHeight(720, 1050, undefined, true), 1050);
  assert.equal(workbenchHeight(720, 1050, 640, true), 640);
});
