import assert from "node:assert/strict";
import { test } from "node:test";
import { keepDismissedPoint } from "../src/scene/reply-hover.ts";

test("dismissing a reply ignores a stationary pointer through hit-region changes until it moves", () => {
  const close = { x: 50, y: 70 };
  let guarded = keepDismissedPoint(close, { x: 50.6, y: 69.6 });
  assert.equal(guarded, close);
  // A temporarily unavailable sample and a late inside sample at the same X.
  guarded = keepDismissedPoint(guarded, null);
  guarded = keepDismissedPoint(guarded, close);
  assert.equal(guarded, close);
  // After a real departure, returning to the exact close position is allowed.
  guarded = keepDismissedPoint(guarded, { x: 300, y: 60 });
  assert.equal(keepDismissedPoint(guarded, close), null);
});
