/** Opening chat can move the list or replace its DOM before the second
 * physical click. Remember the first row briefly without delaying its action. */
export function trackRowDoubleClick(
  first: MouseEvent,
  button: HTMLElement,
  details: () => void,
) {
  if (first.detail !== 1 || first.button !== 0) return;
  const scene = button.closest(".hud-scene");
  if (!scene) return;
  const bounds = button.getBoundingClientRect();
  const doc = button.ownerDocument;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, 500);
  controller.signal.addEventListener("abort", () => clearTimeout(timeout), {
    once: true,
  });
  doc.addEventListener(
    "click",
    (second) => {
      cancel();
      const dx = second.screenX - first.screenX,
        dy = second.screenY - first.screenY;
      const x = first.clientX + dx,
        y = first.clientY + dy;
      if (
        !second.detail ||
        second.button !== 0 ||
        !(second.target instanceof Element) ||
        !scene.contains(second.target) ||
        Math.abs(dx) > 4 ||
        Math.abs(dy) > 4 ||
        x < bounds.left ||
        x >= bounds.right ||
        y < bounds.top ||
        y >= bounds.bottom
      )
        return;
      // If both clicks hit the original button, Chromium emits its own
      // dblclick using the person's native double-click interval.
      if (second.detail > 1 && button.contains(second.target)) return;
      second.preventDefault();
      second.stopImmediatePropagation();
      // A WebView may still emit dblclick on the replacement node in this turn.
      const suppress = (e: MouseEvent) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      doc.addEventListener("dblclick", suppress, { capture: true, once: true });
      setTimeout(() => doc.removeEventListener("dblclick", suppress, true), 0);
      details();
    },
    options,
  );
  for (const event of ["wheel", "keydown", "contextmenu", "pointercancel"])
    doc.addEventListener(event, cancel, options);
  // A row losing DOM focus during layout is expected; only leaving the
  // browser window should cancel the pending physical double-click.
  doc.defaultView?.addEventListener("blur", cancel, {
    signal: controller.signal,
  });
}
