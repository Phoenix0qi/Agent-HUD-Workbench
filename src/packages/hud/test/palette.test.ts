import assert from "node:assert/strict";
import { test } from "node:test";
import {
  palettes,
  paletteFor,
  paletteStyle,
  readingStyle,
  transparency,
} from "../src/palette.ts";
import { glassTint } from "../src/scene/glass.ts";
import {
  focusIndex,
  wheelStep,
  wheelTarget,
} from "../src/panel/session-navigation.ts";

function luminance(color: string) {
  const rgb = color.startsWith("#")
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : color.split(",").map(Number);
  return rgb.reduce((value, n, i) => {
    const v = n / 255;
    return (
      value +
      [0.2126, 0.7152, 0.0722][i] *
        (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
    );
  }, 0);
}
function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
test("four palettes keep copy and badges legible against opaque surfaces", () => {
  for (const [name, p] of Object.entries(palettes)) {
    for (const bg of [p.card, p.base]) {
      for (const fg of [p.ink, p.muted, p.accent, p.active, p.wait]) {
        assert.ok(
          contrast(fg, bg) >= 4.5,
          [name, fg, bg, contrast(fg, bg)].join(" "),
        );
      }
    }
    assert.ok(contrast("#ffffff", p.action) >= 4.5, name);
    assert.ok(contrast(p.ink, p.bar) >= 4.5, name);
  }
});

test("appearance preferences are independent, legacy values have a safe fallback", () => {
  const saved = { lightPalette: "linen", darkPalette: "graphite" } as const;
  assert.equal(paletteFor(saved, false), "graphite");
  assert.equal(paletteFor(saved, true), "linen");
  assert.equal(paletteFor({}, false), "midnight");
  assert.equal(paletteFor({}, true), "porcelain");
  assert.notEqual(
    paletteStyle("linen")["--ah-ink"],
    paletteStyle("graphite")["--ah-ink"],
  );
});
test("transparency clamps corrupt preferences and every slider step changes native tint", () => {
  assert.deepEqual(
    [-2, 0, 0.55, 2, Infinity, NaN].map(transparency),
    [0, 0, 0.55, 1, 0, 0],
  );
  for (const p of Object.values(palettes)) {
    const values = Array.from({ length: 21 }, (_, i) =>
      glassTint(p.base, i / 20),
    );
    assert.deepEqual(values[0], [153, ...p.base.split(",").map(Number)]);
    assert.equal(values.at(-1)?.[0], 64);
    assert.ok(values.slice(1).every(([alpha], i) => alpha < values[i][0]));
  }
});
test("discrete wheel movement clamps and brakes on reversal without retiming small trackpad deltas", () => {
  assert.equal(wheelStep(0.5, 0, 200), 0);
  assert.equal(wheelStep(-10, 0, 200), 0);
  assert.equal(wheelStep(120, 0, 200), 120);
  assert.equal(wheelStep(-3, 1, 200), -54);
  assert.equal(wheelStep(1, 2, 200), 200);
  assert.equal(wheelTarget(50, 150, 120, 250), 250);
  assert.equal(wheelTarget(50, 150, -20, 250), 30);
  assert.equal(wheelTarget(10, 50, -90, 250), 0);
});
test("list keyboard navigation stops at the boundaries and leaves unrelated keys alone", () => {
  assert.equal(focusIndex("ArrowDown", -1, 3), 0);
  assert.equal(focusIndex("ArrowUp", -1, 3), 2);
  assert.equal(focusIndex("ArrowUp", 0, 3), 0);
  assert.equal(focusIndex("ArrowDown", 2, 3), 2);
  assert.equal(focusIndex("Home", 2, 3), 0);
  assert.equal(focusIndex("End", 0, 3), 2);
  assert.equal(focusIndex("End", 0, 0), -1);
  assert.equal(focusIndex("Enter", 1, 3), -1);
});

function overlay(top: string, bottom: string, alpha?: number) {
  const layer = top.startsWith("#")
    ? [1, 3, 5].map((i) => parseInt(top.slice(i, i + 2), 16))
    : top
        .replace(/^rgba\(|\)$/g, "")
        .split(",")
        .map(Number);
  const a = alpha ?? layer[3];
  return bottom
    .split(",")
    .map((v, i) => Math.round(layer[i] * a + Number(v) * (1 - a)))
    .join(",");
}

test("all four palettes protect labels and badges at every slider step on both desktop extremes", () => {
  for (const key of Object.keys(palettes) as (keyof typeof palettes)[]) {
    const p = palettes[key];
    const unchanged = paletteStyle(key);
    for (let n = 0; n <= 100; n++) {
      const t = n / 100;
      const r = readingStyle(key, t);
      assert.equal(r["--ah-transparency"], t);
      if (!n)
        for (const [k, v] of Object.entries(unchanged))
          assert.equal(r[k as keyof typeof r], v);
      for (const desktop of [
        "0,0,0",
        "255,255,255",
        "126,126,126",
        "20,45,167",
        "255,240,38",
      ]) {
        const surface = overlay(p.base, desktop, 1 - t);
        for (const acrylic of [false, true]) {
          const card = overlay(
            p.card,
            surface,
            acrylic ? 0.18 + 0.4 * (1 - t) : 0.58 * (1 - t),
          );
          const base = overlay(r["--ah-shield"], card);
          for (const k of [
            "ink",
            "muted",
            "faint",
            "accent",
            "active",
            "error",
            "wait",
          ] as const) {
            const fg = r[("--ah-" + k) as `--ah-${typeof k}`];
            const bg = ["active", "error", "wait"].includes(k)
              ? overlay(fg, base, 0.09)
              : base;
            const score = contrast(fg, bg);
            assert.ok(
              score >= 4.5,
              [key, t, desktop, k, acrylic, score].join(" "),
            );
          }
        }
        const strip = overlay(r["--ah-bare-shield"], surface);
        assert.ok(contrast(r["--ah-ink"], strip) >= 4.5);
        assert.ok(contrast(r["--ah-muted"], strip) >= 4.5);
        assert.ok(
          contrast(r["--ah-active"], overlay(r["--ah-active"], strip, 0.12)) >=
            4.5,
        );
      }
    }
    assert.deepEqual(unchanged, paletteStyle(key));
    assert.deepEqual(readingStyle(key, -1), readingStyle(key, 0));
    assert.deepEqual(readingStyle(key, NaN), readingStyle(key, 0));
    assert.deepEqual(readingStyle(key, 2), readingStyle(key, 1));
  }
});
