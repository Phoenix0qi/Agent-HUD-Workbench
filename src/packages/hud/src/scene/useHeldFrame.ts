import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { HUDRect } from "../geometry";
import type { HUDNativePointer } from "./useHUDInteraction";

type Point = { x: number; y: number };
type FrameSample = { frame: HUDRect | null; point: Point | null };

function rectContains(rect: HUDRect, point: Point) {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

/** If a resize uncovers a stationary pointer, protect only that point until
 * the pointer moves. The rest of the old card belongs to the desktop again. */
export function stationaryHoverFloor(
  previous: FrameSample,
  frame: HUDRect,
  strip: HUDRect,
  point: Point | null,
  floor: HUDRect | null,
): HUDRect | null {
  if (
    !point ||
    previous.point?.x !== point.x ||
    previous.point.y !== point.y ||
    rectContains(frame, point) ||
    rectContains(strip, point)
  )
    return null;
  if (floor) return rectContains(floor, point) ? floor : null;
  const old = previous.frame;
  if (!old || !rectContains(old, point)) return null;
  const x = Math.max(old.x, point.x - 1);
  const y = Math.max(old.y, point.y - 1);
  return {
    x,
    y,
    width: Math.min(old.x + old.width, point.x + 1) - x,
    height: Math.min(old.y + old.height, point.y + 1) - y,
  };
}

/** `trackPointer` supplies scene coordinates when there is no native host. */
export function useHeldFrame({
  cardVisible,
  pointerInside,
  dragging,
  frame,
  strip,
  nativePointer,
  scene,
}: {
  cardVisible: boolean;
  pointerInside: boolean;
  dragging: boolean;
  frame: HUDRect;
  strip: HUDRect;
  nativePointer?: HUDNativePointer;
  scene: RefObject<HTMLElement | null>;
}) {
  const [heldFrame, setHeldFrame] = useState<HUDRect | null>(null);
  const lastSample = useRef<FrameSample>({ frame: null, point: null });
  useLayoutEffect(() => {
    const point = nativePointer
      ? nativePointer.point
      : lastSample.current.point;
    const next =
      cardVisible && pointerInside && !dragging
        ? stationaryHoverFloor(
            lastSample.current,
            frame,
            strip,
            point,
            heldFrame,
          )
        : null;
    lastSample.current = { frame: cardVisible ? frame : null, point };
    if (next !== heldFrame) setHeldFrame(next);
  }, [
    cardVisible,
    pointerInside,
    dragging,
    frame.x,
    frame.y,
    frame.width,
    frame.height,
    strip.x,
    strip.y,
    strip.width,
    strip.height,
    nativePointer?.point?.x,
    nativePointer?.point?.y,
    heldFrame,
  ]);
  const trackPointer = (event: { clientX: number; clientY: number }) => {
    if (nativePointer) return;
    const bounds = scene.current?.getBoundingClientRect();
    if (!bounds) return;
    const pt = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
    const lastPoint = lastSample.current.point;
    lastSample.current.point = pt;
    if (heldFrame && (lastPoint?.x !== pt.x || lastPoint.y !== pt.y)) {
      setHeldFrame(null);
    }
  };
  return { heldFrame, trackPointer };
}
