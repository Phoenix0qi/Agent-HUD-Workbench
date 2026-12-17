import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineChatLayout } from "../src/scene/inline-chat-layout.ts";

test("the usage list keeps its position when there is room beside it", () => {
  const screen = { width: 1440, height: 800 };
  const strip = { x: 150, y: 0, width: 220, height: 32 };
  const base = { x: 50, y: 0, width: 480, height: 500 };
  const left = inlineChatLayout(screen, base, strip, "top", false);
  assert.equal(left.before, false);
  assert.equal(left.frame.x, base.x);
  assert.equal(left.frame.width, base.width + 420);
  const right = inlineChatLayout(
    screen,
    { ...base, x: 890 },
    strip,
    "top",
    false,
  );
  assert.equal(right.before, true);
  assert.equal(right.frame.x + right.frame.width, 890 + base.width);
});

test("a detached chat stays inside a narrow work area and clears the dock", () => {
  const screen = { width: 520, height: 400 };
  const base = { x: -25, y: -5, width: 560, height: 550 };
  const cases = [
    ["left", { x: 0, y: 70, width: 35, height: 240 }],
    ["right", { x: 485, y: 70, width: 35, height: 240 }],
    ["top", { x: 30, y: 0, width: 400, height: 32 }],
    ["bottom", { x: 30, y: 368, width: 400, height: 32 }],
  ] as const;
  for (const [edge, strip] of cases) {
    const { frame } = inlineChatLayout(screen, base, strip, edge, true);
    assert.ok(frame.x >= 0 && frame.y >= 0);
    assert.ok(frame.x + frame.width <= screen.width);
    assert.ok(frame.y + frame.height <= screen.height);
    if (edge === "left") assert.ok(frame.x >= strip.x + strip.width + 6);
    if (edge === "right") assert.ok(frame.x + frame.width <= strip.x - 6);
    if (edge === "top") assert.ok(frame.y >= strip.y + strip.height + 6);
    if (edge === "bottom") assert.ok(frame.y + frame.height <= strip.y - 6);
  }
});

test("dragging the outer edge preserves the opposite edge and the conversation side", () => {
  const screen = { width: 1400, height: 800 };
  for (const baseX of [30.5, 895.5]) {
    const base = { x: baseX, y: 25, width: 470, height: 520 };
    const strip = { x: baseX + 150, y: 0, width: 170, height: 25 };
    const layout = (width?: number) =>
      inlineChatLayout(screen, base, strip, "top", false, width);
    const auto = layout();
    const edgeX = (frame: typeof base) =>
      auto.before ? frame.x + frame.width : frame.x;
    for (const width of [360, 475, 600, 1017, 2000]) {
      const result = layout(width);
      assert.equal(result.before, auto.before);
      assert.equal(edgeX(result.frame), edgeX(auto.frame));
      assert.equal(result.frame.width, Math.min(width, auto.maxWidth));
      assert.equal(result.frame.y, auto.frame.y);
      assert.equal(result.frame.height, auto.frame.height);
    }
    for (const value of [0, -1, NaN, Infinity]) {
      assert.deepEqual(layout(value), auto);
    }
  }
});

test("a narrow screen keeps the outside border available on either side dock", () => {
  const screen = { width: 510, height: 700 };
  const base = { x: 0, y: 40, width: screen.width, height: 500 };
  for (const edge of ["left", "right"] as const) {
    const strip = {
      x: edge === "left" ? 0 : 480,
      y: 50,
      width: 30,
      height: 70,
    };
    for (const detached of [false, true]) {
      const narrow = inlineChatLayout(screen, base, strip, edge, detached, 1);
      const wide = inlineChatLayout(screen, base, strip, edge, detached, 1600);
      assert.equal(narrow.before, edge === "right");
      assert.equal(narrow.minWidth, 360);
      assert.equal(narrow.frame.width, 360);
      assert.equal(wide.frame.width, detached ? 474 : 510);
      const fixedEdge = (frame: typeof base) =>
        edge === "left" ? frame.x : frame.x + frame.width;
      assert.equal(fixedEdge(narrow.frame), fixedEdge(wide.frame));
      assert.equal(
        fixedEdge(wide.frame),
        edge === "left" ? (detached ? 36 : 0) : detached ? 474 : 510,
      );
    }
  }
});

test("changing displays fits the stored width and keeps the attached dock in reach", () => {
  const base = { x: 240, y: 0, width: 540, height: 450 };
  const strip = { x: 440, y: 0, width: 140, height: 25 };
  const layout = (screenWidth: number, width: number) =>
    inlineChatLayout(
      { width: screenWidth, height: 700 },
      base,
      strip,
      "top",
      false,
      width,
    );
  const small = layout(1020, 1);
  assert.ok(small.frame.x <= 510 && small.frame.x + small.frame.width >= 510);
  assert.equal(small.frame.width, small.minWidth);
  assert.equal(layout(800, 1370).frame.width, 800);
  assert.equal(layout(1920, 1370).frame.width, 1370);
});

test("the desktop split preserves the standalone overview and independently adds a conversation", () => {
  const strip = { x: 1080, y: 0, width: 120, height: 28 };
  for (const overview of [440, 650, 820, 1040]) {
    const layout = (
      extension: number,
      screenWidth = 2280,
      x = 210,
      edge: "top" | "right" = "top",
    ) =>
      inlineChatLayout(
        { width: screenWidth, height: 1060 },
        { x, y: 0, width: overview, height: 800 },
        strip,
        edge,
        false,
        1120,
        { extension, overview, minimum: 360, padding: 22 },
      );
    const small = layout(420),
      large = layout(460);
    assert.equal(small.overviewRange?.value, overview);
    assert.equal(large.overviewRange?.value, overview);
    assert.equal(small.frame.width, overview + 420);
    assert.equal(large.frame.width, overview + 460);
    assert.equal(large.frame.x, small.frame.x);
    assert.equal(large.before, false);
    const shift = layout(420, 1600, 1090);
    assert.equal(shift.before, true);
    assert.equal(
      shift.frame.x + shift.frame.width,
      Math.min(1600, 1090 + overview),
    );
    assert.equal(shift.overviewRange?.value, overview);
    assert.equal(layout(420, 1920, 1920 - overview, "right").before, true);
    assert.ok(layout(420, 950).frame.width <= 950);
    assert.ok(layout(420, 605).frame.width <= 605);
    assert.equal(layout(420).frame.width, overview + 420);
  }
});

test("horizontal desktop docks open left only when the chosen width lacks room on the right", () => {
  for (const edge of ["top", "bottom"] as const) {
    for (const detached of [true, false]) {
      const place = (x: number, extension: number, before?: boolean) =>
        inlineChatLayout(
          { width: 1600, height: 960 },
          { x, y: 48, width: 560, height: 710 },
          { x: x + 200, y: edge === "top" ? 0 : 928, width: 160, height: 32 },
          edge,
          detached,
          undefined,
          { overview: 560, minimum: 360, padding: 22, extension, before },
        );
      assert.equal(place(620, 420).before, false);
      assert.equal(place(620.5, 420).before, true);
      assert.equal(place(620.5, 419).before, false);
      const nearRight = place(950, 420);
      assert.equal(nearRight.before, true);
      assert.equal(nearRight.frame.x, 530);
      assert.equal(nearRight.frame.x + nearRight.frame.width, 1510);
      assert.equal(place(620.5, 350, true).frame.x, 270.5);
      assert.equal(place(550, 760).frame.x, 0);
      assert.equal(place(550, 760).before, true);
      assert.equal(place(490, 760).before, false);
      assert.equal(place(490, 760).frame.x, 280);
      assert.equal(place(520, 760).before, false);
    }
  }
});

test("an inward drag after reaching the left limit preserves the right edge and list seam", () => {
  const layout = (overview: number, extension: number, splitBase?: number) =>
    inlineChatLayout(
      { width: 1350, height: 900 },
      { x: 760 - overview / 2, y: 0, width: overview, height: 700 },
      { x: 680, y: 0, width: 160, height: 28 },
      "top",
      false,
      undefined,
      { overview, extension, minimum: 360, padding: 22, splitBase },
    );
  const start = layout(820, 420);
  assert.equal(start.before, true);
  assert.equal(start.frame.x, 0);
  const basis = start.overviewRange!.basis!;
  const outer = layout(820, 380, basis.splitBase);
  const seam = layout(780, 420, basis.splitBase);
  for (const next of [outer, seam]) {
    assert.equal(next.before, true);
    assert.equal(next.frame.x, 40);
    assert.equal(next.frame.x + next.frame.width, start.frame.width);
  }
  assert.equal(outer.frame.x + 380, start.frame.x + 420);
});

test("clamped split follows the visible seam while the conversation keeps its actual width", () => {
  for (const screenWidth of [1200, 1440]) {
    const layout = (overview: number, extension: number, splitBase?: number) =>
      inlineChatLayout(
        { width: screenWidth, height: 1000 },
        { x: (screenWidth - overview) / 2, y: 0, width: overview, height: 800 },
        { x: screenWidth / 2 - 60, y: 0, width: 120, height: 25 },
        "top",
        false,
        undefined,
        { overview, extension, minimum: 360, padding: 22, splitBase },
      );
    const start = layout(820, 420);
    const basis = start.overviewRange!.basis!;
    const end = layout(780, basis.conversation, basis.splitBase);
    assert.equal(start.frame.x, end.frame.x);
    assert.equal(start.frame.width - end.frame.width, 40);
    assert.equal(end.frame.width - 780, start.frame.width - 820);
  }
});

test("pulling the outer seam inward after the card hit the screen edge preserves the origin", () => {
  for (const screenWidth of [1200, 1440]) {
    const overview = 820;
    const layout = (extension: number, splitBase?: number) =>
      inlineChatLayout(
        { width: screenWidth, height: 1000 },
        { x: (screenWidth - overview) / 2, y: 0, width: overview, height: 800 },
        { x: screenWidth / 2 - 60, y: 0, width: 120, height: 25 },
        "bottom",
        false,
        undefined,
        { overview, extension, minimum: 360, padding: 22, splitBase },
      );
    const start = layout(420);
    const basis = start.overviewRange!.basis!;
    assert.equal(start.maxWidth, start.frame.width);
    const end = layout(basis.conversation - 40, basis.splitBase);
    assert.equal(start.frame.x, end.frame.x);
    assert.equal(start.frame.width - end.frame.width, 40);
    assert.equal(end.overviewRange?.value, start.overviewRange?.value);
  }
});
