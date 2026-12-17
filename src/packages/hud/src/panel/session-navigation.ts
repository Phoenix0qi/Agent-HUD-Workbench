import { selectedRowDelta } from "./session-row-scroll.ts";

/** Only ease discrete mouse notches. Preserve precision trackpads, horizontal
 * gestures, Ctrl+wheel zoom, custom form fields and OS motion preferences. */
export function wheelStep(delta: number, mode: number, height: number) {
  if (!Number.isFinite(delta) || !delta || !height) return 0;
  if (mode === 1) return delta * 18;
  if (mode === 2) return delta * height;
  return Math.abs(delta) >= 48 && Number.isInteger(delta) ? delta : 0;
}
export function wheelTarget(
  top: number,
  previous: number,
  by: number,
  max: number,
) {
  // Reversing direction should brake immediately, even halfway through a step.
  const start = (previous - top) * by > 0 ? previous : top;
  return Math.max(0, Math.min(start + by, max));
}
export function focusIndex(key: string, index: number, count: number) {
  if (!count) return -1;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowUp":
      return index < 0 ? count - 1 : Math.max(index - 1, 0);
    case "ArrowDown":
      return Math.min(count - 1, index + 1);
    default:
      return -1;
  }
}

export function sessionNavigation(box: HTMLElement) {
  const events = new AbortController();
  const signal = events.signal;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const scene = box.closest<HTMLElement>(".hud-scene");
  let frame = 0;
  let current: HTMLElement | null = null;
  let goal = 0;
  let precision = -Infinity;
  const moving = () => scene?.dataset.motion === "on" && !motion.matches;
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    current = null;
  }
  function wheel(event: WheelEvent) {
    const target = event.target;
    if (
      !event.cancelable ||
      event.defaultPrevented ||
      !moving() ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.deltaX ||
      !(target instanceof Element) ||
      target.closest(
        "input, textarea, select, [role=menu], [contenteditable=true]",
      )
    ) {
      stop();
      return;
    }
    const group = target.closest<HTMLElement>(".hud-pin-group-viewport");
    const down = event.deltaY > 0;
    const owner =
      group &&
      (down
        ? group.scrollTop + group.clientHeight < group.scrollHeight - 1
        : group.scrollTop > 1)
        ? group
        : box;
    const by = wheelStep(event.deltaY, event.deltaMode, owner.clientHeight);
    if (!by) precision = event.timeStamp;
    if (!by || event.timeStamp - precision < 150) {
      stop();
      return;
    }
    const start = owner.scrollTop;
    const max = owner.scrollHeight - owner.clientHeight;
    const end = wheelTarget(start, current === owner ? goal : start, by, max);
    stop();
    if (Math.abs(end - start) < 1) return;
    event.preventDefault();
    current = owner;
    goal = end;
    const began = performance.now();
    let last = start;
    function step(now: number) {
      // Cancel on native scrolling, dragging a thumb, or a filter change.
      if (
        !owner.isConnected ||
        Math.abs(last - owner.scrollTop) > 1 ||
        !moving() ||
        box.inert
      )
        return stop();
      const progress = Math.min(1, Math.max(0, now - began) / 155);
      owner.scrollTop = start + (end - start) * (1 - (1 - progress) ** 3);
      last = owner.scrollTop;
      if (progress < 1 && Math.abs(last - end) > 0.5)
        frame = requestAnimationFrame(step);
      else stop();
    }
    frame = requestAnimationFrame(step);
  }
  function key(event: KeyboardEvent) {
    stop();
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof HTMLElement) ||
      (event.target !== box && !event.target.matches(".hud-session-item")) ||
      !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
    )
      return;
    const rows = Array.from(
      box.querySelectorAll<HTMLElement>(".hud-session-item:not(:disabled)"),
    ).filter((row) => row.offsetHeight > 0);
    const index = focusIndex(
      event.key,
      rows.indexOf(event.target),
      rows.length,
    );
    const next = rows[index];
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    const group = next.closest<HTMLElement>(".hud-pin-group-viewport");
    if (event.key === "Home") {
      box.scrollTop = 0;
      if (group) group.scrollTop = 0;
    }
    const header = next
      .closest(".hud-session-project")
      ?.querySelector(".hud-project-controls");
    for (const viewport of group ? [group, box] : [box]) {
      const rect = next.getBoundingClientRect();
      const visible = viewport.getBoundingClientRect();
      const inset =
        group && viewport === box
          ? 0
          : (header?.getBoundingClientRect().height ?? 0);
      viewport.scrollTop += selectedRowDelta(
        rect.top - visible.top,
        rect.height,
        visible.height,
        inset,
      );
    }
  }
  box.addEventListener("wheel", wheel, { signal, passive: false });
  box.addEventListener("keydown", key, { signal });
  box.addEventListener("pointerdown", stop, { signal, capture: true });
  motion.addEventListener("change", stop, { signal });
  return () => {
    events.abort();
    stop();
  };
}
