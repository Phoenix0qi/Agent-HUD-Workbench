import { test } from "node:test";
import assert from "node:assert/strict";
import {
  layout,
  readLayout,
  saveLayout,
} from "../src/lib/statistics-layout.ts";

test("statistics layout accepts only durable preferences and known filters", () => {
  const safe = layout({
    tab: "workspace",
    recordState: "unread",
    workspaceProject: "D:/项目",
    workspaceState: "running",
    watchOpen: false,
    source: "codex",
    recordProject: "__unassigned__",
    providers: ["codex"],
    models: ["o3"],
    kinds: ["output"],
    arrangement: "active",
  });
  assert.equal(safe.watchOpen, false);
  assert.deepEqual(
    layout({
      ...safe,
      draft: "hidden",
      search: "hidden",
      title: "hidden",
      session: { id: "hidden" },
    }),
    safe,
  );
  assert.deepEqual(
    layout({
      tab: "bad",
      recordState: "bad",
      watchOpen: 1,
      kinds: ["bad"],
      models: ["bad", 2],
      source: "\n",
      providers: [],
      arrangement: "wrong",
    }),
    layout(null),
  );
});

test("layout updates preserve other tabs without saving search, draft, or conversation", () => {
  const content = new Map<string, string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => content.get(k),
      setItem: (k: string, v: string) => content.set(k, v),
    },
  });
  try {
    const input = {
      tab: "sessions",
      workspaceState: "unread" as const,
      search: "SECRET",
      draft: "SECRET",
      session: "SECRET",
    };
    saveLayout(input);
    saveLayout({ watchOpen: false });
    assert.equal(readLayout(true).tab, "sessions");
    assert.equal(readLayout(true).workspaceState, "unread");
    assert.equal(readLayout(true).watchOpen, false);
    assert.deepEqual(readLayout(false), layout(null));
    assert.ok(![...content.values()].join("").includes("SECRET"));
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
