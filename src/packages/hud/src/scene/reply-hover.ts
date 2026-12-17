import {
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type RefObject,
} from "react";
import type { HUDNativePointer } from "./useHUDInteraction";

type Point = { x: number; y: number };

/** Hit-region changes can report outside then inside without a mouse move.
 * WebView click coordinates round to CSS pixels; native samples may not. */
export function keepDismissedPoint(
  clicked: Point | null,
  sample?: Point | null,
) {
  if (!clicked || !sample) return clicked;
  return Math.abs(sample.x - clicked.x) <= 1 &&
    Math.abs(sample.y - clicked.y) <= 1
    ? clicked
    : null;
}

export function useReplyHover(
  standalone: boolean,
  opening: boolean,
  collapse: () => void,
  suppressHover: RefObject<boolean>,
  scene: RefObject<HTMLElement | null>,
  nativePointer: HUDNativePointer | undefined,
  dismiss: () => void,
) {
  const clicked = useRef<Point | null>(null);
  // A reply can arrive while a hover of the resting strip is still counting down.
  useLayoutEffect(() => {
    if (standalone && opening) collapse();
  }, [standalone, opening, collapse]);
  useLayoutEffect(() => {
    clicked.current = keepDismissedPoint(clicked.current, nativePointer?.point);
  }, [nativePointer]);

  function dismissNews(event?: MouseEvent<HTMLButtonElement>) {
    if (standalone && event) {
      suppressHover.current = true;
      const bounds = nativePointer && scene.current?.getBoundingClientRect();
      clicked.current =
        event.detail && bounds
          ? { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
          : (nativePointer?.point ?? null);
      collapse();
    }
    dismiss();
  }

  const blocksHover = () => standalone || clicked.current !== null;
  return { dismissNews, blocksHover };
}
