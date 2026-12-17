import { panelPadding } from "./panel-padding";
import { useWorkbench } from "../panel/workbench-layout";
import type { Approval, IslandEvent, Snapshot } from "@agent-hud/protocol";
import { compactAlertDockWidth } from "../alerts/CompactAlertView";
import { dockEnds, endAnchor, type EndSide } from "../ends/end-geometry";
import { horizontal, type HUDRect, type StripMetrics } from "../geometry";
import { cardRect, dragSurfaceGeometry, parkedRect } from "../placement";
import {
  HUD_METRICS,
  vendorKey,
  type HUDConfig,
  type HUDEdge,
  type HUDVendor,
} from "../model";
import { peekLineWidth } from "./AgentPeek";
import { simpleEdgeMargin, surfaceBorder } from "./simple-panel";
import { useNotchGeometry } from "./NotchSurface";
import { useRequestDelivery } from "./request-delivery";
import { snapshotLanguage } from "@agent-hud/ui/format";
import { panelDuration } from "../hud-metrics";
import { columnsFit } from "./inline-chat-layout";
import { useInlineChatLayout } from "./useInlineChatLayout";
import { sessionPanelHeight, workbenchHeight } from "./session-panel-height";
export { hudGround } from "./hud-ground";

export interface UseHUDLayoutArgs {
  config: HUDConfig;
  snapshot: Snapshot;
  vendors: HUDVendor[];
  metrics: StripMetrics;
  screen: { width: number; height: number };
  notchFrame?: HUDRect;
  contentHeight: number;
  systemLight: boolean;
  open: boolean;
  chatOpen?: boolean;
  chatWidth?: number;
  hasSessionPanel?: boolean;
  pinned: boolean;
  dragging: boolean;
  reduceMotion: boolean;
  nativeGlass?: boolean;
  hovered: string | null;
  request?: Approval;
  event?: IslandEvent;
  inUsagePanel?: boolean;
  requestsCount: number;
  /** The end whose panel shows, and how many each end shows. */
  ends: { view: EndSide | null; counts: Record<EndSide, number> };
}

export function useHUDLayout({
  config,
  snapshot,
  vendors,
  metrics,
  screen,
  notchFrame,
  contentHeight,
  systemLight,
  open,
  chatOpen = false,
  chatWidth,
  hasSessionPanel = false,
  pinned,
  dragging,
  reduceMotion,
  nativeGlass,
  hovered,
  request,
  event,
  inUsagePanel = false,
  requestsCount,
  ends,
}: UseHUDLayoutArgs) {
  const edge: HUDEdge = config.mode === "notch" ? "top" : config.edge;
  const strip =
    config.mode === "notch" && notchFrame
      ? notchFrame
      : parkedRect(screen, metrics, config);
  const grab = dragSurfaceGeometry(strip, config, metrics.radius, screen);
  const endRects = dockEnds(strip, edge, config, metrics, screen, ends.counts);
  // An open chat shows alerts in its companion column and keeps its own anchor.
  const layoutEnd = chatOpen ? null : ends.view;
  const fromEnd = layoutEnd ? endRects[layoutEnd] : undefined;
  const light =
    config.appearance === "light" ||
    (config.appearance === "system" && systemLight);

  // A standalone event stays anchored to its sender while other marks are hovered.
  const sender = fromEnd ? undefined : (request ?? event);
  const layoutSender = !chatOpen && !inUsagePanel ? sender : undefined;
  const standaloneAlert =
    !chatOpen && Boolean(request || (event && !inUsagePanel));
  const focusedVendor = fromEnd
    ? undefined
    : layoutSender && config.mode !== "notch"
      ? vendors.find((v) => v.key === vendorKey(layoutSender.source))
      : config.separatesAgents && config.mode !== "notch"
        ? vendors.find((v) => v.key === hovered)
        : undefined;

  const delivery = useRequestDelivery(snapshot, request, focusedVendor?.key);

  // The inspector, like a message, is a card of its own beside the dock;
  // only the notch grows it out of itself.
  const detached =
    config.mode !== "notch" &&
    Boolean(focusedVendor || standaloneAlert || layoutEnd === "clip");
  const peek = Boolean(
    open &&
    !chatOpen &&
    detached &&
    !pinned &&
    !standaloneAlert &&
    focusedVendor,
  );
  const scale = Math.max(
    1,
    (config.mode === "simple" ? config.simpleSize : 26) / 26,
  );
  const simplePeek = Boolean(peek && config.mode === "simple");
  const surfaceFlare = open
    ? HUD_METRICS.expandedFlare
    : HUD_METRICS.collapsedFlare;
  const flared = !detached && config.mode !== "simple";
  // The frame's outline, inside its width and height (border-box).
  const border = surfaceBorder(config.mode, detached, simplePeek);
  const { sizes } = useWorkbench();
  const baseWidth =
    hasSessionPanel && sizes.width
      ? Math.min(screen.width - 16, sizes.width)
      : config.panelWidth;
  const sideWidth =
    !horizontal(edge) && !detached
      ? 404 + metrics.width + 12 + surfaceFlare + 16
      : 0;
  const fullWidth =
    layoutEnd === "clip"
      ? 380 + (detached || horizontal(edge) ? 0 : metrics.width + 12)
      : standaloneAlert
        ? 470
        : focusedVendor
          ? Math.max(440, config.panelWidth - 100)
          : sideWidth
            ? Math.min(screen.width - 16, Math.max(baseWidth, sideWidth))
            : baseWidth;
  // On a side edge the line starts behind the dock, so it reads as the dock growing; that side carries no text.
  const peekTuck =
    simplePeek && !horizontal(edge) ? Math.round(strip.width / 2) : 0;
  const peekWidth =
    simplePeek && focusedVendor
      ? peekLineWidth(
          focusedVendor,
          scale,
          snapshotLanguage(snapshot),
          peekTuck,
          snapshot.settings.quotaDisplay,
        )
      : 196 * scale;
  const { bodyPadding, surfacePadding } = panelPadding(
    config,
    edge,
    metrics,
    detached,
    light,
    flared,
    surfaceFlare,
  );
  const panePadding = surfacePadding.left + surfacePadding.right + 2 * border;
  const paneRoom =
    screen.width - (!horizontal(edge) && detached ? strip.width + 6 : 0);
  const overviewWidth =
    fullWidth + (config.mode === "notch" ? 2 * surfaceFlare : 0);
  const sessionHeight = workbenchHeight(
    contentHeight + 2 * border,
    sessionPanelHeight(screen.height, strip, edge, detached),
    sizes.height,
    chatOpen && !columnsFit(paneRoom, overviewWidth, panePadding),
  );
  const workbench =
    chatOpen || (hasSessionPanel && !standaloneAlert && !ends.view);
  const targetSize =
    !open && (request || event)
      ? {
          width:
            config.mode === "notch"
              ? config.notchWidth + 256
              : Math.min(
                  compactAlertDockWidth(
                    request,
                    event,
                    requestsCount,
                    scale,
                    snapshotLanguage(snapshot),
                  ),
                  screen.width,
                ),
          height:
            config.mode === "notch"
              ? Math.max(38, config.notchHeight)
              : 26 * scale,
        }
      : peek && focusedVendor
        ? {
            width: peekWidth,
            height: simplePeek
              ? 26 * scale
              : (20 +
                  (1 +
                    focusedVendor.quotas.length +
                    (focusedVendor.balance ? 1 : 0)) *
                    18) *
                scale,
          }
        : {
            width: fullWidth,
            height:
              open && workbench
                ? sessionHeight
                : Math.max(
                    80,
                    Math.min(contentHeight + 2 * border, screen.height - 80),
                  ),
          };

  const focusedIndex = vendors.findIndex((v) => v.key === focusedVendor?.key);
  // ScreenHUD.eventMark: when an alert's vendor isn't on the dock strip, anchor to the middle of the strip.
  const anchor = fromEnd
    ? endAnchor(fromEnd, edge)
    : focusedIndex >= 0
      ? (horizontal(edge) ? strip.x : strip.y) + metrics.centers[focusedIndex]
      : layoutSender && config.mode !== "notch"
        ? horizontal(edge)
          ? strip.x + strip.width / 2
          : strip.y + strip.height / 2
        : undefined;
  const placed = cardRect(
    screen,
    strip,
    edge,
    targetSize,
    detached,
    anchor,
    simplePeek && !horizontal(edge) ? -strip.width / 2 : 6,
  );
  const baseFrame =
    config.mode === "notch"
      ? {
          ...placed,
          x: placed.x - surfaceFlare,
          width: placed.width + surfaceFlare * 2,
        }
      : placed;
  const extension =
    sizes.conversation ??
    (chatWidth ? Math.max(314, chatWidth - config.panelWidth) : 420);
  const panes = {
    overview: fullWidth,
    splitBase: sizes.splitBase,
    extension,
    padding: panePadding,
    minimum: sideWidth || 360,
  };
  const chatLayout = useInlineChatLayout(
    chatOpen,
    screen,
    baseFrame,
    strip,
    edge,
    detached,
    chatWidth,
    panes,
  );
  const frame = chatLayout?.frame ?? baseFrame;
  const cardVisible = !dragging && (open || Boolean(request || event));
  // The notch grows sideways for the ends that show.
  const { head: headWing, tail: tailWing } = endRects.wings;
  const collapsedCanvas = {
    ...strip,
    x: strip.x - 8 - headWing,
    width: strip.width + 16 + headWing + tailWing,
  };
  const notchRadius = cardVisible
    ? open
      ? 26
      : Math.max(metrics.radius, 14)
    : metrics.radius;
  const notchGeometry = useNotchGeometry(
    cardVisible ? frame : collapsedCanvas,
    cardVisible ? surfaceFlare : 8,
    notchRadius,
    reduceMotion || Boolean(nativeGlass) || dragging,
    panelDuration(config),
  );

  // Cards carry their own padding, so the panel around them keeps less.
  // The body's own width: the frame's, less its outline on both sides.
  const measurementWidth = Math.max(
    1,
    Math.min(fullWidth, screen.width) - 2 * border,
  );

  return {
    edge,
    strip,
    endRects,
    grab,
    light,
    sender,
    focusedVendor,
    delivery,
    detached,
    peek,
    scale,
    simplePeek,
    peekTuck,
    targetSize,
    surfaceFlare,
    flared,
    frame,
    chatLayout,
    cardVisible,
    notchGeometry,
    bodyPadding,
    surfacePadding,
    marginStyle: config.mode === "simple" ? simpleEdgeMargin(edge) : {},
    measurementWidth,
    workbench,
    paneWidth: frame.width - panePadding,
    border,
  };
}
