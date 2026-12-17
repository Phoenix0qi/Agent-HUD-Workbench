import {
  useEffect,
  useRef,
  type PointerEvent as Pointer,
  type CSSProperties,
} from "react";
import { useT } from "@agent-hud/ui/format-context";
import {
  previewSize,
  draggedSize,
  cancelSize,
  setSize,
  clampSize,
  useWorkbench,
  type Part,
  type SplitBasis,
} from "./workbench-layout";
import "./panel-split.css";

type Range = {
  value: number;
  min: number;
  max: number;
  centerRoom?: number;
  basis?: SplitBasis;
};
type Drag = Range & {
  id: number;
  pos: number;
  node: HTMLElement;
  direction: number;
};
export function PanelSplit({
  part,
  grip = part,
  label,
  vertical = false,
  direction = 1,
  range,
  style,
  measure,
}: {
  part: Part;
  grip?: Part;
  label: string;
  vertical?: boolean;
  direction?: number;
  range: Range;
  style?: CSSProperties;
  measure?: (node: HTMLElement) => Range;
}) {
  const { active, sizes } = useWorkbench();
  const t = useT();
  const drag = useRef<Drag | null>(null);
  function release() {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.node.hasPointerCapture(d.id)) d.node.releasePointerCapture(d.id);
  }
  function cancel() {
    if (!drag.current) return;
    release();
    cancelSize(part);
  }
  function pos(e: Pointer) {
    return vertical ? e.clientX : e.clientY;
  }
  function moved(e: Pointer, d: Drag) {
    return clampSize(
      draggedSize(d.value, (pos(e) - d.pos) * d.direction, d.centerRoom),
      d.min,
      d.max,
    );
  }
  useEffect(() => {
    const stop = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drag.current && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", stop, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", stop, true);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [part]);
  const value = clampSize(
    part === "globalPins" || part === "pinnedProjects"
      ? range.value
      : (sizes[part] ?? range.value),
    range.min,
    range.max,
  );
  return (
    <div
      role="separator"
      aria-label={label}
      title={label + " · " + t("Double-click to reset")}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(Math.min(range.min, range.max))}
      aria-valuemax={Math.round(range.max)}
      aria-valuenow={value}
      tabIndex={0}
      data-split={grip}
      data-active={active === part || undefined}
      className="hud-panel-split"
      style={style}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary || active || drag.current) return;
        e.stopPropagation();
        e.preventDefault();
        const node = e.currentTarget,
          r = measure?.(node) ?? range;
        node.setPointerCapture(e.pointerId);
        drag.current = { ...r, node, id: e.pointerId, direction, pos: pos(e) };
        previewSize(part, clampSize(r.value, r.min, r.max), r.basis);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.id === e.pointerId) previewSize(part, moved(e, d), d.basis);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const n = moved(e, d);
        release();
        if (Math.abs(pos(e) - d.pos) < 2) cancelSize(part);
        else setSize(part, n, d.basis);
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id === e.pointerId) cancel();
      }}
      onPointerCancel={cancel}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setSize(part);
      }}
      onKeyDown={(e) => {
        if (active || e.ctrlKey || e.altKey || e.metaKey) return;
        const r = measure?.(e.currentTarget) ?? range;
        const step = (e.shiftKey ? 40 : 8) * direction;
        const dec = vertical ? "ArrowLeft" : "ArrowUp",
          inc = vertical ? "ArrowRight" : "ArrowDown";
        const n =
          e.key === inc
            ? r.value + step
            : e.key === dec
              ? r.value - step
              : e.key === "Home"
                ? r.min
                : e.key === "End"
                  ? r.max
                  : undefined;
        if (n === undefined && e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        setSize(
          part,
          n === undefined ? undefined : clampSize(n, r.min, r.max),
          n === undefined ? undefined : r.basis,
        );
      }}
    >
      <span aria-hidden="true" />
      {active === part && <output aria-hidden="true">{value}px</output>}
    </div>
  );
}
