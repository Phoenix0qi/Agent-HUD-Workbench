import assert from "node:assert/strict";
import { test } from "node:test";
import { selectedRowDelta } from "../src/panel/session-row-scroll.ts";

test("opening a stacked chat keeps a bottom selection inside the reduced list", () => {
  // 650 × 850 viewport at 125% scaling, after scrolling to the last row.
  const rowTop = 221.515625;
  const rowHeight = 32.578125;
  const panel = 106.15625;
  const delta = selectedRowDelta(rowTop, rowHeight, panel, 28);
  assert.equal(delta, 147.9375);
  assert.equal(
    selectedRowDelta(rowTop - Math.round(delta), rowHeight, panel, 28),
    0,
  );
});

test("only rows under the sticky header need a leading offset", () => {
  assert.equal(selectedRowDelta(10, 32, 136, 28), -18);
  assert.equal(selectedRowDelta(10, 32, 136, 0), 0);
  assert.equal(selectedRowDelta(-80, 32, 136, 28), -108);
  assert.equal(selectedRowDelta(98, 37, 136, 28), 0);
  assert.equal(selectedRowDelta(99.7, 37, 136, 28), 0);
});

test("both directions settle when the viewport is smaller than a row and its header", () => {
  for (const viewport of [28, 50, 76, 100, 320]) {
    for (const top of [-90, 0, 14, 87, 224]) {
      const delta = selectedRowDelta(top, 38, viewport, 28);
      assert.equal(selectedRowDelta(top - delta, 38, viewport, 28), 0);
    }
  }
});
