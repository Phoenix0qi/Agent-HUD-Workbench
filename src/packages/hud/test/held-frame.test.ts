import assert from "node:assert/strict";
import { test } from "node:test";
import { stationaryHoverFloor } from "../src/scene/useHeldFrame.ts";

const large = { x: 20, y: 10, width: 500, height: 300 };
const small = { x: 70, y: 10, width: 300, height: 120 };
const strip = { x: 120, y: 0, width: 100, height: 10 };

test("a shrinking card protects the stationary pointer, then releases a move onto the exposed desktop", () => {
  const still = { x: 135.5, y: 200.5 };
  const prior = { frame: large, point: still };
  const after = { frame: small, point: still };
  const floor = stationaryHoverFloor(prior, small, strip, still, null);
  assert.ok(floor);
  assert.ok(floor.width <= 2 && floor.height <= 2);
  assert.equal(stationaryHoverFloor(after, small, strip, still, floor), floor);
  const departed = { x: 132, y: 200 };
  assert.equal(
    stationaryHoverFloor(after, small, strip, departed, floor),
    null,
  );
  assert.equal(stationaryHoverFloor(after, small, strip, departed, null), null);
});

test("moving out as the card shrinks in the same render does not create a hover floor", () => {
  const started = { x: 135, y: 129.75 };
  const stopped = { x: 135, y: 130.25 };
  const previous = { frame: large, point: started };
  assert.equal(
    stationaryHoverFloor(previous, small, strip, stopped, null),
    null,
  );
  assert.equal(
    stationaryHoverFloor(
      { frame: small, point: stopped },
      small,
      strip,
      stopped,
      null,
    ),
    null,
  );
});

test("a resized card only protects a known pointer it actually uncovered", () => {
  for (const point of [
    null,
    { x: 490, y: 320 },
    { x: 100, y: 50 },
    { x: 130, y: 5 },
  ])
    assert.equal(
      stationaryHoverFloor({ frame: large, point }, small, strip, point, null),
      null,
    );
});
