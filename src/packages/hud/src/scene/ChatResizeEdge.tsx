import {
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useT } from "@agent-hud/ui/format-context";
import { setSize, previewSize, cancelSize } from "../panel/workbench-layout";
import type { inlineChatLayout } from "./inline-chat-layout";

export interface ChatResizeProps {
  layout: ReturnType<typeof inlineChatLayout>;
  onPreview: (width: number | undefined) => void;
  onCommit: (width: number) => void;
}

export function ChatResizeEdge({
  layout,
  inset,
  onPreview,
  onCommit,
}: ChatResizeProps & { inset: number }) {
  const t = useT();
  const { before, minWidth, maxWidth, frame } = layout;
  const direction = before ? -1 : 1;
  const drag = useRef<{
    id: number;
    node: HTMLElement;
    x: number;
    width: number;
    direction: number;
  } | null>(null);
  const splitBase = layout.overviewRange?.basis?.splitBase;
  function commit(width: number) {
    if (layout.baseWidth)
      setSize(
        "conversation",
        width ? width - layout.baseWidth : undefined,
        splitBase ? { splitBase } : undefined,
      );
    onCommit(width);
  }
  function clamp(width: number) {
    return Math.min(maxWidth, Math.max(minWidth, Math.round(width)));
  }
  function draggedWidth(event: ReactPointerEvent) {
    const held = drag.current;
    if (!held || event.pointerId !== held.id) return;
    return clamp(held.width + held.direction * (event.clientX - held.x));
  }
  function release() {
    const held = drag.current;
    if (!held) return;
    drag.current = null;
    if (held.node.hasPointerCapture(held.id))
      held.node.releasePointerCapture(held.id);
  }
  useEffect(() => {
    const cancel = () => {
      if (!drag.current) return;
      release();
      cancelSize("conversation");
      onPreview(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drag.current && !event.isComposing) {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [onPreview]);
  const label = t("Resize conversation width");
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={Math.round(minWidth)}
      aria-valuemax={Math.round(maxWidth)}
      aria-valuenow={Math.round(frame.width)}
      tabIndex={0}
      title={label + " · " + t("Double-click to reset")}
      onDoubleClick={() => commit(0)}
      className="hud-chat-resize-edge"
      data-side={before ? "left" : "right"}
      style={before ? { left: inset } : { right: inset }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault(); // Keep the draft's caret and native typing lease.
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          node: event.currentTarget,
          x: event.clientX,
          width: frame.width,
          direction,
        };
        if (layout.baseWidth)
          previewSize("conversation", frame.width - layout.baseWidth, {
            splitBase,
          });
        onPreview(frame.width);
      }}
      onPointerMove={(event) => {
        const width = draggedWidth(event);
        if (width !== undefined) {
          if (layout.baseWidth)
            previewSize("conversation", width - layout.baseWidth, {
              splitBase,
            });
          onPreview(width);
        }
      }}
      onPointerUp={(event) => {
        const width = draggedWidth(event);
        if (width === undefined) return;
        const changed = width !== Math.round(drag.current!.width);
        release();
        if (changed) commit(width);
        else {
          cancelSize("conversation");
          onPreview(undefined);
        }
      }}
      onLostPointerCapture={(event) => {
        if (event.pointerId !== drag.current?.id) return;
        drag.current = null;
        cancelSize("conversation");
        onPreview(undefined);
      }}
      onPointerCancel={(event) => {
        if (event.pointerId !== drag.current?.id) return;
        release();
        cancelSize("conversation");
        onPreview(undefined);
      }}
      onKeyDown={(event) => {
        if (drag.current || event.altKey || event.ctrlKey || event.metaKey)
          return;
        const step = (event.shiftKey ? 64 : 16) * direction;
        let width: number;
        switch (event.key) {
          case "Enter":
            event.preventDefault();
            event.stopPropagation();
            commit(0);
            return;
          case "ArrowLeft":
            width = frame.width - step;
            break;
          case "ArrowRight":
            width = frame.width + step;
            break;
          case "Home":
            width = minWidth;
            break;
          case "End":
            width = maxWidth;
            break;
          default:
            return;
        }
        event.preventDefault();
        const next = clamp(width);
        if (next !== Math.round(frame.width)) commit(next);
      }}
    />
  );
}
