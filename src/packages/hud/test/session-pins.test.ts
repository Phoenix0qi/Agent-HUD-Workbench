import assert from "node:assert/strict";
import { test } from "node:test";

test("pins keep only source and id, survive restart, and follow changes across windows", async (t) => {
  const values = new Map<string, string>();
  const events = new EventTarget();
  const storage = {
    get length() {
      return values.size;
    },
    key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  for (const [key, value] of [
    ["localStorage", storage],
    ["window", events],
  ] as const) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const notify = (key: string | null) =>
    events.dispatchEvent(Object.assign(new Event("storage"), { key }));
  const module = "../src/panel/session-pins.ts";
  const a = await import(module);
  const b = await import(module + "?another-window");
  const one = { source: "a", id: 'same:"id' };
  const two = { source: "b", id: one.id };
  a.toggleSessionPin({ ...one, title: "do not store", cwd: "/private" });
  const keyOne = [...values.keys()][0];
  notify(keyOne);
  assert.deepEqual(b.getSessionPins(), [one]);
  b.toggleSessionPin(two);
  const keyTwo = [...values.keys()].find((k) => k !== keyOne)!;
  notify(keyTwo);
  assert.deepEqual(a.getSessionPins(), [two, one]);
  assert.equal(a.isSessionPinned(one, a.getSessionPins()), true);
  assert.equal(
    a.isSessionPinned({ source: "c", id: one.id }, a.getSessionPins()),
    false,
  );
  assert.doesNotMatch(
    JSON.stringify([...values]),
    /do not store|private|cwd|title/,
  );

  values.set("agenthud.workbench.session-pin.broken", "1578000");
  a.toggleSessionPin({ source: "a", id: "" });
  a.toggleSessionPin({ id: "missing-source" });
  const restart = await import(module + "?restart");
  assert.deepEqual(restart.getSessionPins(), [two, one]);
  restart.toggleSessionPin(one);
  notify(keyOne);
  assert.deepEqual(a.getSessionPins(), [two]);
  values.clear();
  notify(null);
  assert.deepEqual(b.getSessionPins(), []);
  storage.setItem = () => {
    throw new Error("storage unavailable");
  };
  a.toggleSessionPin(one);
  assert.deepEqual(a.getSessionPins(), [one]);
  a.toggleSessionPin(one);
  assert.deepEqual(a.getSessionPins(), []);
});
