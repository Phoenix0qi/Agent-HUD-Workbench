import assert from "node:assert/strict";
import { test } from "node:test";
import { reduceHover, type HoverState } from "../src/hover.ts";
import { fastHover, panelDuration } from "../src/hud-metrics.ts";
import {
  glassPieces,
  acrylicGround,
  dockGround,
  orderedGlass,
  type GlassFrame,
} from "../src/scene/glass.ts";

const panel: GlassFrame = {
  mode: "simple",
  screen: { width: 2560, height: 1440 },
  frame: { x: 220, y: 44, width: 940, height: 655 },
  cardVisible: true,
  detached: false,
  peek: false,
  surfaceFlare: 16,
  moving: false,
};

test("the entire physical glass rectangle stays inside every rounded corner", () => {
  for (const detached of [false, true]) {
    const r = detached ? 22 : 26;
    for (const dpi of [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
      for (const x of [0, 13.5, 21.25, 2020]) {
        for (const y of [0, 14.5, 620]) {
          const frame = { x, y, width: 540, height: 820 };
          const pieces = glassPieces({ ...panel, frame, detached });
          assert.equal(pieces.length, 1);
          const [p] = pieces;
          assert.equal(p.radius, 0);
          const left = Math.round(p.x * dpi);
          const right = left + Math.round(p.width * dpi);
          const top = Math.round(p.y * dpi);
          const bottom = top + Math.round(p.height * dpi);
          for (const dx of [left - x * dpi, (x + frame.width) * dpi - right])
            for (const dy of [top - y * dpi, (y + frame.height) * dpi - bottom])
              assert.ok(Math.hypot(r * dpi - dx, r * dpi - dy) < r * dpi);
        }
      }
    }
  }
});

test("no material on a dock, a peek or during a resize, even at 125% DPI", () => {
  // Five 12pt logos, 8pt gaps and 4pt end padding in the reported tab.
  const tab = { x: 974, y: 0, width: 100, height: 20 };
  assert.deepEqual(
    glassPieces({ ...panel, cardVisible: false, frame: tab }),
    [],
  );
  assert.deepEqual(glassPieces({ ...panel, cardVisible: false }), []);
  assert.deepEqual(glassPieces({ ...panel, detached: true, peek: true }), []);
  for (let w = 200; w < 1800; w++) {
    assert.deepEqual(
      glassPieces({
        ...panel,
        moving: true,
        frame: { ...panel.frame, width: w },
      }),
      [],
    );
  }
  const notch = glassPieces({ ...panel, mode: "notch" });
  assert.deepEqual(notch, [
    { x: 246, y: 54, width: 888, height: 635, radius: 0 },
  ]);
});

test("full canvas, invalid and undersize frames are rejected before insetting", () => {
  const full = { x: 0, y: 0, ...panel.screen };
  for (const frame of [
    full,
    { ...full, width: 2559, height: 1439 },
    { ...full, width: 11 },
    { ...full, height: 13 },
    { ...full, x: NaN },
    { ...panel.frame, y: -2 },
    { ...panel.frame, height: 1500 },
  ]) {
    assert.deepEqual(glassPieces({ ...panel, frame }), []);
  }
  assert.deepEqual(
    glassPieces({ ...panel, mode: "notch", surfaceFlare: -1 }),
    [],
  );
});

test("only the dock controls its resting opacity, with no leftover rim at full transparency", () => {
  for (const light of [false, true]) {
    assert.equal(
      dockGround(light, 0, false).fill,
      light ? "rgba(246,248,252,1)" : "rgba(17,20,25,1)",
    );
    assert.ok(dockGround(light, 0.35, false).fill.endsWith(",0.65)"));
    assert.ok(dockGround(light, 1, false).outline.endsWith(",0)"));
    assert.ok(dockGround(light, 1, false).fill.endsWith(",0)"));
    assert.deepEqual(
      dockGround(light, 0.75, false),
      dockGround(light, 0.75, true),
    );
  }
  assert.notEqual(
    acrylicGround(true, 0.2).fill,
    acrylicGround(false, 0.2).fill,
  );
  assert.equal(acrylicGround(false, 1).fill, acrylicGround(false, 2).fill);
});

test("native glass is serial even when the app closes before reply or the API fails", async () => {
  const applied: number[] = [];
  const lay = orderedGlass(async (pieces) => {
    await new Promise((resolve) => setTimeout(resolve, pieces.length));
    applied.push(pieces.length);
    if (pieces.length === 1) throw new Error("unsupported");
    return true;
  });
  const card = glassPieces(panel);
  const result = await Promise.all([
    lay([card[0], { ...card[0], width: 110 }], true),
    lay([], true),
    lay([card[0]], false),
    lay([], false),
  ]);
  assert.deepEqual(applied, [2, 0, 1, 0]);
  assert.deepEqual(result, [true, true, false, true]);
});

test("a slow host gets only the current panel size and the final hide", async () => {
  const sent: number[] = [];
  let done!: () => void;
  const busy = new Promise<void>((resolve) => {
    done = resolve;
  });
  const lay = orderedGlass(async (pieces) => {
    sent.push(pieces[0]?.width ?? 0);
    await busy;
    return true;
  });
  const card = glassPieces(panel);
  const first = lay(card, true);
  await Promise.resolve();
  let desired = 0;
  const drag = Array.from({ length: 100 }, (_, i) => {
    desired = i;
    return lay([{ ...card[0], width: 950 + i }], true, () => desired === i);
  });
  done();
  await Promise.all([first, ...drag]);
  const stale = lay(card, true, () => false);
  await lay([], true);
  assert.equal(await stale, false);
  assert.deepEqual(sent, [920, 1049, 0]);
});

test("25 ms hover deadlines apply on both edges, with rapid reversal and stale timers", () => {
  const timing = { hoverDelayMs: 25, collapseDelayMs: 25 };
  assert.equal(fastHover(timing), true);
  assert.equal(panelDuration(timing), 0.12);
  assert.equal(fastHover({ ...timing, collapseDelayMs: 50 }), false);
  let state: HoverState = { phase: "collapsed" };
  const push = (type: "enter" | "leave" | "timer", now: number) =>
    (state = reduceHover(state, { type, now }, timing)).phase;
  for (let t = 0; t < 100000; t += 100) {
    assert.equal(push("enter", t), "opening");
    assert.equal(push("leave", t + 10), "collapsed");
    assert.equal(push("enter", t + 12), "opening");
    assert.equal(push("timer", t + 25), "opening");
    assert.equal(push("timer", t + 36), "opening");
    assert.equal(push("timer", t + 37), "open");
    assert.equal(push("leave", t + 40), "closing");
    assert.equal(push("enter", t + 61), "open");
    assert.equal(push("timer", t + 65), "open");
    assert.equal(push("leave", t + 66), "closing");
    assert.equal(push("timer", t + 90), "closing");
    assert.equal(push("timer", t + 91), "collapsed");
  }
});
