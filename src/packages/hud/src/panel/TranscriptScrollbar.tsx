import { useLayoutEffect, useRef, type RefObject } from "react";

/** Pointer shortcut for the keyboard-scrollable conversation region. The
 * thumb overlays the viewport, so showing it never rewraps the transcript. */
export function TranscriptScrollbar({
  viewport,
  content,
}: {
  viewport: RefObject<HTMLDivElement | null>;
  content: RefObject<HTMLDivElement | null>;
}) {
  const thumb = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = viewport.current!,
      handle = thumb.current!;
    const inset = 2;
    let travel = 0,
      range = 0,
      startY = 0,
      startTop = 0,
      dragging = false;
    let hide: ReturnType<typeof setTimeout>;
    function draw() {
      const track = Math.max(0, el.clientHeight - 2 * inset);
      range = Math.max(0, el.scrollHeight - el.clientHeight);
      const height = Math.min(
        track,
        Math.max(24, (track * el.clientHeight) / Math.max(1, el.scrollHeight)),
      );
      travel = track - height;
      handle.hidden = range < 1 || travel < 1;
      handle.style.height = height + "px";
      handle.style.transform =
        "translateY(" +
        (inset + (range ? (travel * el.scrollTop) / range : 0)) +
        "px)";
    }
    function reveal() {
      clearTimeout(hide);
      handle.dataset.visible = "true";
      if (!dragging)
        hide = setTimeout(() => delete handle.dataset.visible, 1000);
    }
    const scroll = () => {
      draw();
      reveal();
    };
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0 || !travel) return;
      e.preventDefault();
      dragging = true;
      startY = e.clientY;
      startTop = el.scrollTop;
      handle.setPointerCapture(e.pointerId);
      reveal();
    };
    const move = (e: PointerEvent) => {
      if (dragging && handle.hasPointerCapture(e.pointerId) && travel)
        el.scrollTop = startTop + ((e.clientY - startY) * range) / travel;
    };
    const end = () => {
      if (dragging) {
        dragging = false;
        reveal();
      }
    };
    const resize = new ResizeObserver(draw);
    resize.observe(el);
    resize.observe(content.current!);
    el.addEventListener("scroll", scroll, { passive: true });
    handle.addEventListener("pointerdown", down);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
    draw();
    return () => {
      clearTimeout(hide);
      resize.disconnect();
      el.removeEventListener("scroll", scroll);
      handle.removeEventListener("pointerdown", down);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
    };
  }, [viewport, content]);
  return (
    <div
      ref={thumb}
      data-hud-scroll-thumb=""
      aria-hidden="true"
      className="inline-chat-scroll-thumb"
    />
  );
}
