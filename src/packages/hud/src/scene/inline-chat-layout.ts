import type { HUDRect } from "../geometry";
import type { HUDEdge } from "../model";

export function columnsFit(room: number, overview: number, padding: number) {
  return room >= 660 + padding && room >= overview + 314;
}

/** Grow from the existing card, preserving its original column where there
 * is room. A detached card must also leave the strip clear. Coordinates are
 * logical pixels within this screen's native work-area canvas. */
export function inlineChatLayout(
  screen: { width: number; height: number },
  base: HUDRect,
  strip: HUDRect,
  edge: HUDEdge,
  detached: boolean,
  preferredWidth?: number,
  panes?: {
    overview: number;
    extension: number;
    minimum: number;
    padding: number;
    splitBase?: number;
    before?: boolean;
  },
) {
  const gap = 6;
  const left = detached && edge === "left" ? strip.x + strip.width + gap : 0;
  const right = detached && edge === "right" ? strip.x - gap : screen.width;
  const top = detached && edge === "top" ? strip.y + strip.height + gap : 0;
  const bottom = detached && edge === "bottom" ? strip.y - gap : screen.height;
  const automaticWidth = Math.max(1, Math.min(right - left, base.width + 420));
  const height = Math.max(1, Math.min(bottom - top, base.height));
  // On a desktop, add the conversation to the standalone overview. Never
  // redistribute the total by a percentage. Side docks always open inward.
  const room = right - left;
  const across = edge === "top" || edge === "bottom";
  const availableLeft = base.x - left;
  const availableRight = right - base.x - base.width;
  if (panes && columnsFit(room, base.width, panes.padding)) {
    const minWidth = Math.max(660 + panes.padding, base.width + 314);
    const width = Math.min(
      room,
      Math.max(minWidth, base.width + panes.extension),
    );
    const extension = width - base.width;
    const extra = base.width - panes.overview;
    const center = strip.x + strip.width / 2;
    // Prefer the right when it fits. Otherwise choose the roomier side so
    // the overview only moves if neither side can fit the conversation.
    const before = across
      ? (panes.before ??
        (availableRight < extension && availableLeft > availableRight))
      : edge === "right";
    // When the conversation already touches the screen edge, moving the
    // centre grip should move the seam, not enlarge the other pane. Retain
    // the visible extension and the clamped starting position on commit.
    // Save the occupied span, not the old list width. The same anchor then
    // also works when the *outside* edge moves back away from the screen.
    const reference = Math.min(Math.max(width, panes.splitBase ?? 0), room);
    const pinned =
      across &&
      (before ? availableLeft : availableRight) <= reference - base.width;
    const x = pinned
      ? before
        ? left + reference - width
        : right - reference
      : before
        ? base.x + base.width - width
        : base.x;
    const frame = {
      x: Math.max(left, Math.min(right - width, x)),
      y: Math.max(top, Math.min(bottom - height, base.y)),
      width,
      height,
    };
    const max = Math.min(1280, (pinned ? reference : room) - extension - extra);
    return {
      frame,
      before,
      minWidth,
      maxWidth: pinned ? reference : room,
      baseWidth: base.width,
      overviewRange: {
        value: panes.overview,
        min: Math.min(
          max,
          Math.max(panes.minimum, 660 + panes.padding - extension - extra),
        ),
        max,
        centerRoom:
          across && !pinned
            ? Math.min(center - left, right - center) - extra / 2
            : undefined,
        basis: pinned
          ? { splitBase: reference, conversation: extension }
          : undefined,
      },
    };
  }
  if (panes && room >= 660 + panes.padding) {
    const width = Math.min(room, Math.max(360, preferredWidth || base.width));
    const x = Math.max(left, Math.min(right - width, base.x));
    return {
      frame: {
        x,
        y: Math.max(top, Math.min(bottom - height, base.y)),
        width,
        height,
      },
      before: edge === "right" || (across && availableLeft > availableRight),
      baseWidth: 0,
      overviewRange: undefined,
      minWidth: 360,
      maxWidth: room,
    };
  }
  const before = edge === "right" || (across && availableLeft > availableRight);
  const wantedX = before ? base.x + base.width - automaticWidth : base.x;
  const automaticX = Math.max(left, Math.min(right - automaticWidth, wantedX));
  // The overview edge stays where the original expanded card placed it,
  // including when that card already had to shift to fit the work area.
  const fixedX = before ? automaticX + automaticWidth : automaticX;
  const maxWidth = Math.max(1, before ? fixedX - left : right - fixedX);
  const stripCenter = strip.x + strip.width / 2;
  const anchorWidth =
    !detached && (edge === "top" || edge === "bottom")
      ? Math.abs(fixedX - stripCenter)
      : 0;
  const minWidth = Math.min(maxWidth, Math.max(360, Math.ceil(anchorWidth)));
  const width =
    preferredWidth !== undefined &&
    Number.isFinite(preferredWidth) &&
    preferredWidth > 0
      ? Math.max(minWidth, Math.min(maxWidth, Math.round(preferredWidth)))
      : automaticWidth;
  const frame = {
    x: before ? fixedX - width : fixedX,
    y: Math.max(top, Math.min(bottom - height, base.y)),
    width,
    height,
  };
  return {
    frame,
    before,
    minWidth,
    maxWidth,
    baseWidth: 0,
    overviewRange: undefined,
  };
}
