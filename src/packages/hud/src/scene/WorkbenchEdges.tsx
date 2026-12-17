import { useT } from "@agent-hud/ui/format-context";
import { usePanelServices } from "../PanelContext";
import { PanelSplit } from "../panel/PanelSplit";
import { sessionPanelHeight } from "./session-panel-height";
import type { HUDRect } from "../geometry";
import type { HUDEdge } from "../model";

export function WorkbenchEdges({
  screen,
  edge,
  chat,
  frame,
  strip,
  detached,
  inset,
}: {
  screen: { width: number; height: number };
  edge: HUDEdge;
  chat: boolean;
  frame: HUDRect;
  strip: HUDRect;
  detached: boolean;
  inset: number;
}) {
  const t = useT();
  const services = usePanelServices();
  if (!services?.chat) return null;
  const across = edge === "top" || edge === "bottom";
  const cx = strip.x + strip.width / 2;
  const cy = strip.y + strip.height / 2;
  const bottom = across ? edge === "bottom" : cy > screen.height / 2;
  const right = across ? cx > screen.width / 2 : edge === "right";
  const heights = {
    value: frame.height,
    min: 300,
    max: sessionPanelHeight(screen.height, strip, edge, detached),
    centerRoom: across ? undefined : Math.min(cy, screen.height - cy),
  };
  const widths = {
    value: Math.max(1, frame.width - inset * 2),
    min: 360,
    max: Math.min(1280, screen.width - 20 - inset * 2),
    centerRoom: across ? Math.min(cx, screen.width - cx) : undefined,
  };
  return (
    <>
      <PanelSplit
        part="height"
        label={t("Resize panel height")}
        direction={bottom ? -1 : 1}
        range={heights}
        style={bottom ? { top: 0 } : { bottom: 0 }}
      />
      {!chat && (
        <PanelSplit
          part="width"
          vertical
          label={t("Resize panel width")}
          direction={right ? -1 : 1}
          range={widths}
          style={right ? { left: inset } : { right: inset }}
        />
      )}
    </>
  );
}
