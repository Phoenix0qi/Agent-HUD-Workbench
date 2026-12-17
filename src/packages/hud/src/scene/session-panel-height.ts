import type { HUDRect } from "../geometry";
import type { HUDEdge } from "../model";

/** The native canvas already excludes Windows' taskbar. Keep a small margin
 * at the other edge, and leave a detached top or bottom dock unobstructed. */
export function sessionPanelHeight(
  height: number,
  strip: HUDRect,
  edge: HUDEdge,
  detached: boolean,
) {
  let available = height;
  if (detached && edge === "top")
    available = height - strip.y - strip.height - 6;
  if (detached && edge === "bottom") available = strip.y - 6;
  const margin = Math.min(16, Math.round(Math.max(0, available) * 0.03));
  return Math.max(1, available - margin);
}

/** The overview owns the window height. A conversation adds width and
 * scrolls inside that height. Only a vertically stacked view needs space
 * for a second row. No transcript content participates in these metrics. */
export function workbenchHeight(
  overview: number,
  available: number,
  saved: number | undefined,
  stacked: boolean,
) {
  if (saved) return Math.min(available, Math.max(stacked ? 360 : 300, saved));
  return stacked ? available : Math.min(available, Math.max(300, overview));
}

/** Allocate a stable reading area before the first message arrives. */
export function stackedListHeight(height: number, gap: number) {
  const available = Math.max(0, height - gap);
  const minChat = Math.min(220, Math.ceil(available * 0.6));
  const sharedList = Math.min(
    Math.floor(available * 0.46),
    available - minChat,
  );
  const chat = Math.max(360, Math.ceil(available * 0.4));
  return Math.max(sharedList, available - chat);
}
