import assert from "node:assert/strict";
import { test } from "node:test";
import { contextTrigger, listenMenu } from "../src/panel/menu-events.ts";

// Exercise the shared policy without depending on WebView2 or a live HUD.
function surface() {
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    activeElement: null as unknown,
  });
  function item() {
    return {
      isConnected: true,
      focus() {
        doc.activeElement = this;
      },
    };
  }
  const row = {
    ...item(),
    ownerDocument: doc,
    querySelector: () => null,
    getBoundingClientRect: () => ({ left: 10 }),
  } as unknown as HTMLElement;
  const buttons = [item(), item()];
  const popup = {
    querySelectorAll: () => buttons,
    contains: (target: unknown) => buttons.some((b) => b === target),
  } as unknown as HTMLElement;
  let closed = 0;
  function open() {
    return listenMenu(row, popup, () => closed++);
  }
  const press = (key: string) =>
    doc.dispatchEvent(
      Object.assign(new Event("keydown", { cancelable: true }), { key }),
    );
  return { doc, row, buttons, popup, open, press, closed: () => closed };
}

test("transient focus, unrelated scroll and a press inside the menu do not dismiss", () => {
  const ui = surface();
  const stop = ui.open();
  ui.doc.dispatchEvent(
    Object.assign(new Event("pointerdown"), {
      composedPath: () => [ui.popup, ui.doc],
    }),
  );
  for (const type of [
    "focusin",
    "focusout",
    "blur",
    "focus",
    "scroll",
    "visibilitychange",
  ])
    ui.doc.dispatchEvent(new Event(type));
  assert.equal(ui.closed(), 0);
  ui.doc.dispatchEvent(new Event("pointerdown"));
  assert.equal(ui.closed(), 1);
  stop();
  ui.doc.dispatchEvent(new Event("pointerdown"));
  assert.equal(ui.closed(), 1);
});

test("one menu per document, escape returns focus and teardown leaves no listeners", () => {
  const ui = surface(),
    other = surface();
  const stopFirst = ui.open(),
    stopOther = other.open(),
    stop = ui.open();
  stopFirst();
  assert.equal(ui.closed(), 1);
  assert.equal(other.closed(), 0);
  assert.equal(ui.doc.activeElement, ui.buttons[0]);
  for (const key of ["ArrowUp", "ArrowDown", "End", "Home", "ArrowDown"])
    ui.press(key);
  assert.equal(ui.doc.activeElement, ui.buttons[1]);
  assert.equal(ui.press("Escape"), false);
  assert.equal(ui.doc.activeElement, ui.row);
  assert.equal(ui.closed(), 2);
  stop();
  assert.equal(ui.press("Escape"), true);
  assert.equal(ui.closed(), 2);
  other.doc.hidden = true;
  other.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(other.closed(), 1);
  stopOther();
});

test("secondary down opens immediately, native follow-up once, keyboard fallback and Tab", () => {
  const ui = surface();
  const opened: number[] = [];
  const trigger = contextTrigger(({ x }) => opened.push(x));
  const event = {
    currentTarget: ui.row,
    target: null,
    preventDefault() {},
    stopPropagation() {},
  };
  trigger.onPointerDown({ ...event, button: 0 } as never);
  trigger.onPointerDown({ ...event, button: 2, clientX: 77 } as never);
  const stop = ui.open();
  trigger.onContextMenu({
    ...event,
    type: "contextmenu",
    clientX: 77,
  } as never);
  assert.deepEqual(opened, [77]);
  assert.equal(ui.press("Tab"), true);
  assert.equal(ui.closed(), 1);
  stop();
  trigger.onContextMenu({
    ...event,
    type: "contextmenu",
    clientX: 25,
  } as never);
  trigger.onKeyDown({ ...event, key: "F10", shiftKey: true } as never);
  trigger.onKeyDown({ ...event, key: "ContextMenu" } as never);
  assert.deepEqual(opened, [77, 25, 30, 30]);
});
