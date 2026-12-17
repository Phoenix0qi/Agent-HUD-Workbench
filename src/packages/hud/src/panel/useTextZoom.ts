import {
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { startupLayout, screenKey } from "./workbench-preset";
import {
  normal,
  adjustText,
  textKey,
  validScale,
  type TextScale,
  type TextArea,
} from "./text-scale";

const key = "agenthud.workbench.text.v1." + screenKey;
function read(): TextScale {
  if (startupLayout?.textScale) return startupLayout.textScale;
  try {
    return (
      validScale(JSON.parse(localStorage.getItem(key) ?? "null")) ?? normal
    );
  } catch {
    return normal;
  }
}
let scale = read();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const getScale = () => scale;
export const useScale = () => useSyncExternalStore(subscribe, getScale);

export function restoreScale(value: TextScale) {
  if (value.chat === scale.chat && value.overview === scale.overview) return;
  scale = value;
  try {
    localStorage.setItem(key, JSON.stringify(scale));
  } catch {
    /* Keep the change for this window. */
  }
  listeners.forEach((fn) => fn());
}

export function changeScale(target: TextArea, change: -1 | 0 | 1) {
  restoreScale(adjustText(scale, target, change));
  window.dispatchEvent(
    new CustomEvent("agenthud-text-size", { detail: target }),
  );
}

// The size of the Win32 surface is independent of the text. Let both the live
// pane and its measuring copy wrap at exactly the same font metrics.
export function useTextZoom(
  scene: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const size = useScale();
  useLayoutEffect(() => {
    const el = scene.current;
    if (!el || !enabled) return;
    const box = el.querySelector<HTMLElement>(
      ".hud-expanded-surface .hud-session-rows",
    );
    const start = box?.getBoundingClientRect().top ?? 0;
    const anchor =
      box && box.scrollTop > 0
        ? Array.from(
            box.querySelectorAll<HTMLElement>(
              ".hud-session-row,.hud-session-project-heading",
            ),
          ).find(
            (n) =>
              n.getBoundingClientRect().bottom > start + 28 &&
              !n.matches(".hud-session-project-heading:disabled"),
          )
        : undefined;
    const top = anchor?.getBoundingClientRect().top;
    el.style.setProperty("--hud-overview-type", String(size.overview / 100));
    el.style.setProperty("--hud-chat-type", String(size.chat / 100));
    el.dataset.overviewLarge = String(size.overview > 110);
    el.dataset.chatLarge = String(size.chat > 110);
    if (box && anchor && top !== undefined)
      box.scrollTop += anchor.getBoundingClientRect().top - top;
  }, [scene, enabled, size]);
  useEffect(() => {
    const root = scene.current;
    if (!root || !enabled) return;
    const area = (node: EventTarget | null): TextArea | undefined => {
      if (
        !(node instanceof Element) ||
        !root.contains(node) ||
        node.closest("[inert],[data-hud-measurement]")
      )
        return;
      const row = node.closest<HTMLElement>("[data-scale-area]");
      if (row) return row.dataset.scaleArea as TextArea;
      if (node.closest(".inline-session-chat")) return "chat";
      if (node.closest(".hud-source-hover-panel")) return "overview";
    };
    function keydown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.getModifierState("AltGraph")) return;
      const change = textKey(e);
      const target = area(e.target);
      if (!target || change === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      changeScale(e.altKey ? "both" : target, change);
    }
    let last = -Infinity;
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey || !e.deltaY || e.defaultPrevented) return;
      const target = area(e.target);
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now - last < 75) return;
      last = now;
      changeScale(e.altKey ? "both" : target, e.deltaY < 0 ? 1 : -1);
    }
    // Opening a row replaces its DOM node when the second pane mounts.
    // Follow only an explicit user click, never an automatic refresh.
    const opened = (e: MouseEvent) => {
      if (
        !e.isTrusted ||
        !(e.target instanceof Element) ||
        !e.target.closest(".hud-session-item")
      )
        return;
      const source = e.target.closest(".hud-session-item");
      requestAnimationFrame(() => {
        if (
          !root.isConnected ||
          (document.activeElement !== document.body &&
            document.activeElement !== source)
        )
          return;
        root
          .querySelector<HTMLElement>(
            ".hud-expanded-surface .inline-chat-transcript",
          )
          ?.focus({ preventScroll: true });
      });
    };
    root.addEventListener("click", opened, true);
    root.addEventListener("keydown", keydown, true);
    root.addEventListener("wheel", wheel, { capture: true, passive: false });
    return () => {
      root.removeEventListener("click", opened, true);
      root.removeEventListener("keydown", keydown, true);
      root.removeEventListener("wheel", wheel, true);
    };
  }, [scene, enabled]);
}
