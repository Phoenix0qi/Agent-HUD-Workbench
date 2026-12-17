import type {
  KeyboardEvent as Key,
  MouseEvent as Mouse,
  PointerEvent as Pointer,
} from "react";

export type MenuAnchor = { row: HTMLElement; x: number };
type Current = { row: HTMLElement; dismiss: () => void };
const menus = new WeakMap<Document, Current>();

/** On Windows the webview may consume contextmenu. Open on the secondary
 * press and deduplicate its later contextmenu without a timing threshold. */
export function contextTrigger(open: (anchor: MenuAnchor) => void) {
  function show(e: Mouse<HTMLElement> | Key<HTMLElement>) {
    const row = e.currentTarget;
    if (
      e.target &&
      e.target instanceof Element &&
      e.target.closest(
        "input, textarea, select, [contenteditable], [data-workbench-menu]",
      )
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "contextmenu" && menus.get(row.ownerDocument)?.row === row)
      return;
    const x =
      "clientX" in e && e.clientX
        ? e.clientX
        : row.getBoundingClientRect().left + 20;
    open({ row, x });
  }
  return {
    onPointerDown: (e: Pointer<HTMLElement>) => {
      if (e.button === 2) show(e);
    },
    onContextMenu: show,
    onKeyDown: (e: Key<HTMLElement>) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) show(e);
    },
  };
}

/** One active menu per webview. WebView2 can return focus to the row or
 * briefly blur the window even between pressing and releasing a menu item.
 * Only explicit dismissal gestures and actual visibility changes close it. */
export function listenMenu(
  row: HTMLElement,
  popup: HTMLElement,
  dismiss: () => void,
) {
  const doc = row.ownerDocument;
  menus.get(doc)?.dismiss();
  const current = { row, dismiss };
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  menus.set(doc, current);
  const outside = (e: Event) => {
    if (!e.composedPath().includes(popup)) dismiss();
  };
  const hidden = () => {
    if (doc.hidden) dismiss();
  };
  const items = () =>
    Array.from(
      popup.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
  const key = (e: KeyboardEvent) => {
    if (e.key === "Tab") {
      dismiss();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
      const target =
        row.querySelector<HTMLElement>(
          ".hud-session-item, .hud-session-project-heading",
        ) ?? row;
      if (target.isConnected) target.focus({ preventScroll: true });
      return;
    }
    if (
      !popup.contains(doc.activeElement) ||
      !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    const buttons = items();
    const i = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : (i + buttons.length + (e.key === "ArrowDown" ? 1 : -1)) %
            buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  };
  doc.addEventListener("pointerdown", outside, options);
  doc.addEventListener("keydown", key, options);
  doc.addEventListener("visibilitychange", hidden, options);
  items()[0]?.focus({ preventScroll: true });
  return () => {
    if (menus.get(doc) === current) menus.delete(doc);
    controller.abort();
  };
}
