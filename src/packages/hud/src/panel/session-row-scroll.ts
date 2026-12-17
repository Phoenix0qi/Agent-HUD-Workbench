/** Move the list just enough to expose the row below the sticky header.
 * Leave a fractional pixel of tolerance at the ends of a scroller. */
export function selectedRowDelta(
  top: number,
  height: number,
  viewport: number,
  header: number,
): number {
  const end = Math.max(0, viewport - height);
  const start = Math.min(header, end);
  const delta = top < start ? top - start : Math.max(0, top - end);
  return Math.abs(delta) < 1 ? 0 : delta;
}

/** Opening chat can replace the list, halve its viewport and load more rows
 * asynchronously. Scroll only this list, never the parent, focused input or
 * transcript. Once the reader scrolls, their position takes precedence. */
export function restoreSessionRows(
  box: HTMLElement,
  top: number,
  selected: boolean,
  groups: ReadonlyMap<string, number>,
  locating = false,
) {
  for (const group of box.querySelectorAll<HTMLElement>(
    ".hud-pin-group-viewport",
  )) {
    const saved = groups.get(group.dataset.group!);
    if (saved) group.scrollTop = saved;
  }
  if (!selected && !top) return;
  const resize = new ResizeObserver(reveal);
  const pages = new MutationObserver(restore);
  const events = new AbortController();
  let restoring = top > 0;
  function stop() {
    pages.disconnect();
    resize.disconnect();
    events.abort();
  }
  function reveal() {
    const row = box.querySelector('.hud-session-item[aria-pressed="true"]');
    if (!row || !box.clientHeight) return false;
    const group = row.closest<HTMLElement>(".hud-pin-group-viewport");
    const header = row
      .closest(".hud-session-project")
      ?.querySelector(".hud-project-controls");
    // A shortened pin group has its own scrollbar and sticky headings.
    // Reveal inside that group before measuring against the outer list.
    for (const scroller of group ? [group, box] : [box]) {
      const rect = row.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      const delta = selectedRowDelta(
        rect.top - viewport.top,
        rect.height,
        viewport.height,
        group && scroller === box
          ? 0
          : (header?.getBoundingClientRect().height ?? 0),
      );
      if (delta) scroller.scrollTop += delta;
    }
    // An old snapshot may present an out-of-scope row above the list
    // until the targeted preview arrives. Keep following that row into
    // its real project. Manual scroll/pointer/keyboard still stop this.
    if (locating && row.closest(".hud-located-outside")) return false;
    return true;
  }
  function restore() {
    if (restoring) {
      box.scrollTop = top;
      restoring = box.scrollTop < top - 1;
    }
    if (selected ? reveal() : !restoring) pages.disconnect();
  }
  for (const name of ["wheel", "pointerdown", "keydown"])
    box.addEventListener(name, stop, { passive: true, signal: events.signal });
  if (selected) resize.observe(box);
  pages.observe(box, { childList: true, subtree: true });
  restore();
  return stop;
}
