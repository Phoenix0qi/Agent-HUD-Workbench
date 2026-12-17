import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionProjectGroups } from "../src/panel/session-project-groups.ts";
import type { Session } from "@agent-hud/protocol";

function row(id: string, project: string, minute: number) {
  return {
    project,
    source: "codex",
    id,
    lastMessageAt: new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString(),
  } as Session;
}

test("pinned projects precede active projects without reordering their sessions", () => {
  const input = [
    row("aa", "D:/old/demo", 1),
    row("ab", "d:/OLD/Demo/", 4),
    row("ac", "C:/work/demo", 2),
    row("ad", "/latest", 44),
    row("ae", "/next", 43),
  ];
  const pins = ["d:/old/demo", "/not-in-view", "c:/work/demo"];
  const order = (rows: Session[], keys: string[]) =>
    sessionProjectGroups(rows, "none", {}, {}, undefined, keys).map((g) => [
      g.key,
      ...g.sessions.map((s) => s.id),
    ]);
  assert.deepEqual(order(input, pins), [
    ["d:/old/demo", "ab", "aa"],
    ["c:/work/demo", "ac"],
    ["/latest", "ad"],
    ["/next", "ae"],
  ]);
  assert.deepEqual(
    order(
      [...input, row("aa", "D:/old/demo", 8), row("af", "/next", 45)],
      pins,
    ).slice(0, 3),
    [
      ["d:/old/demo", "aa", "ab"],
      ["c:/work/demo", "ac"],
      ["/next", "af", "ae"],
    ],
  );
  assert.deepEqual(
    order(input, []).map((g) => g[0]),
    ["/latest", "/next", "d:/old/demo", "c:/work/demo"],
  );
  assert.equal(
    sessionProjectGroups(input, "none", {}, {}, undefined, pins)[1].label,
    "C:/work/demo",
  );
});

test("the masked picture uses the original key for priority, never for display", () => {
  const masked = sessionProjectGroups(
    [row("first", "Project 1", 5), row("last", "Project 2", 1)],
    "none",
    {},
    {},
    (name) => (name === "Project 2" ? "d:/work/demo" : undefined),
    ["d:/work/demo"],
  );
  assert.equal(masked[0].label, "Project 2");
  assert.ok(!JSON.stringify(masked).includes("work/demo"));
});

test("project pins persist independently of older single-session pins and project preferences", async (t) => {
  const prefix = "agenthud.workbench.project-pin.";
  const oldPin = 'agenthud.workbench.session-pin.["codex","one"]',
    oldView = "agenthud.workbench.project-view.d:/a/demo";
  const data = new Map<string, string>([
    [oldPin, "1234"],
    [oldView, '{"collapsed":true,"limit":7,"extra":0}'],
    [prefix + "invalid", "no timestamp"],
    [prefix + " ", "122"],
  ]);
  const events = new EventTarget();
  const storage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  for (const [name, value] of [
    ["localStorage", storage],
    ["window", events],
  ] as const) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const notify = (key: string | null) =>
    events.dispatchEvent(Object.assign(new Event("storage"), { key }));
  const module = "../src/panel/project-pins.ts";
  const one = await import(module),
    two = await import(module + "?second");
  const a = "d:/a/demo",
    b = "d:/b/demo";
  assert.deepEqual(one.getProjectPins(), []);
  one.toggleProjectPin("D:/A/Demo/");
  notify(prefix + a);
  assert.deepEqual(two.getProjectPins(), [a]);
  two.toggleProjectPin(b);
  notify(prefix + b);
  assert.deepEqual(one.getProjectPins(), [b, a]);
  const restart = await import(module + "?restart");
  assert.deepEqual(restart.getProjectPins(), [b, a]);
  restart.toggleProjectPin("D:\\B\\Demo");
  notify(prefix + b);
  assert.deepEqual(one.getProjectPins(), [a]);
  assert.equal(data.get(oldPin), "1234");
  assert.equal(data.get(oldView), '{"collapsed":true,"limit":7,"extra":0}');
  data.clear();
  notify(null);
  assert.deepEqual(one.getProjectPins(), []);
  storage.setItem = () => {
    throw new Error("blocked");
  };
  one.toggleProjectPin(a);
  assert.deepEqual(one.getProjectPins(), [a]);
  one.toggleProjectPin(a);
  assert.deepEqual(one.getProjectPins(), []);
});
