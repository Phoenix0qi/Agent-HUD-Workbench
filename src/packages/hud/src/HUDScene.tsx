import { useWorkbench } from "./panel/workbench-layout";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { HUDSceneProps } from "./scene/scene-props";
export { HUDArtwork as HUDLogo } from "./HUDArtwork";
import { DockMemory } from "./bots/mark-director";
import { HUDExpandedSurface } from "./scene/HUDExpandedSurface";
import { HUDInstructions } from "./scene/HUDInstructions";
import { HUDMarkStrip } from "./scene/HUDMarkStrip";
import { FlightLayer } from "./scene/FlightLayer";
import { NotchGlow } from "./scene/NotchSurface";
import { useHUDDrag, type HUDDragStartArgs } from "./scene/useHUDDrag";
import { useHUDInteraction } from "./scene/useHUDInteraction";
import { useHUDLayout } from "./scene/useHUDLayout";
import { usePanelCommand } from "./scene/usePanelCommand";
import { useDomTyping } from "./scene/useDomTyping";
import { useEditHold } from "./scene/useEditHold";
import { useHeldFrame } from "./scene/useHeldFrame";
import { MeasuringCopy } from "./scene/MeasuringCopy";
import { DockEnds } from "./ends/DockEnds";
import { useDockEnds } from "./ends/useDockEnds";
import { useClipEnd, useInspectView } from "./inspect/useClipEnd";
import { RestingStrip } from "./scene/RestingStrip";
import { useRest } from "./scene/useRest";
import { paletteFor } from "./palette";
import "./scene/material.css";
import { sceneStyle, useHUDGlass } from "./scene/useHUDGlass";
export { orderedGlass } from "./scene/glass";
import { HoverFloor, SceneBackdrop } from "./scene/SceneFloors";
import { usePanelHandoffs } from "./scene/usePanelHandoffs";
import { useScenePanel } from "./scene/useScenePanel";
import { InlineChatColumns } from "./scene/InlineChatColumns";
import { useInlineChatPanel } from "./scene/useInlineChatPanel";
import { useSceneAlerts } from "./scene/useSceneAlerts";
import { useGlowColors } from "./scene/useGlowColors";
import { useStripMetrics } from "./scene/useStripMetrics";
import {
  useSceneConfig,
  useSceneWidth,
  useSystemLight,
} from "./scene/useSceneMeasures";
import { GuideDock } from "./GuideDock";
import { usePanelServices } from "./PanelContext";
import { useHoverMachine } from "./hover";
import { HUD_METRICS, configuredVendors } from "./model";
import { ListedSessionsContext } from "./panel/listed-sessions";
import { HUDGroundProvider } from "./ground";

export type {
  HUDConfig,
  HUDDecision,
  HUDEdge,
  HUDMode,
  HUDUpdateNotice,
} from "./model";
export { defaultHUDConfig, HUD_METRICS } from "./model";
export type { HUDDragPreview, HUDDragStartArgs } from "./scene/useHUDDrag";
export type { HUDNativePointer } from "./scene/useHUDInteraction";
export type { HUDFlight, HUDFlightCommand } from "./scene/flight-queue";

export type { HUDSceneProps } from "./scene/scene-props";

/** One screen per native HUD window. */
export function HUDScene({
  snapshot,
  config: supplied,
  onConfigure,
  onChangeLook,
  onChatWindowWidthChange,
  onStats,
  update,
  onUpdate,
  onDragStart,
  dragEndSequence = 0,
  dragPreview,
  nativePointer,
  layGlass,
  underPointer = true,
  textFocused = false,
  botDirections,
  onBotLooked,
  glowHidden = false,
  notchFrame,
  onRequestDecision,
  className = "",
  height = 440,
  renderBackdrop,
  panelCommand,
  flights,
  guide,
}: HUDSceneProps) {
  const { sourceConfig, config, reduceMotion, nativeGlass } = useSceneConfig(
    supplied,
    dragPreview,
    snapshot.settings.animations,
    layGlass,
  );
  const ends = useDockEnds(reduceMotion);
  const id = useId().replaceAll(":", "");
  const scene = useRef<HTMLElement>(null);
  const dockMemory = useRef(new DockMemory());
  const width = useSceneWidth(scene);
  const defaultHeight: number = HUD_METRICS.defaultPanelHeight;
  const [contentHeight, setContentHeight] = useState(defaultHeight);
  const systemLight = useSystemLight();
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  // A browser pick, ⌥Z or the markup window closing holds the clip window up,
  // as typing does.
  const inspected = useInspectView(pointerInside, ends.setHovered);
  const suppressHover = useRef(false);
  const hover = useHoverMachine(config);
  const { domTyping, checkDomTyping, typingHandlers } = useDomTyping(
    scene,
    hover.open,
    nativePointer?.menuOpen,
  );
  const panelServices = usePanelServices();
  const { locked, active, answering } = useWorkbench();
  const held = Boolean(locked || active || answering);
  const vendors = useMemo(
    () => configuredVendors(snapshot, config),
    [snapshot, config.mode, config.panelLayout.order, config.panelLayout.hud],
  );
  const { holdActive, endHold, enter, leave } = useEditHold({
    hover,
    panelServices,
    config,
    vendors,
    hovered,
    setHovered,
    setPinned,
  });
  const { state, forceOpen, collapse } = hover;
  const chat = useInlineChatPanel({
    scene,
    checkDomTyping,
    pointerInside: pointerInside || held,
    collapse,
    menuOpen: Boolean(nativePointer?.menuOpen),
    collapseDelay: config.collapseDelayMs,
    savedWidth: config.chatWindowWidth,
    saveWidth: onChatWindowWidthChange,
  });
  const { selection } = chat;
  const typing = Boolean(
    textFocused || domTyping || inspected.hold || selection || held,
  );
  usePanelCommand(panelCommand, {
    config,
    vendors,
    setHovered,
    setPinned,
    forceOpen,
    collapse: chat.closeAfterLeave,
  });
  const panelOpen = hover.open || holdActive || Boolean(selection);
  const clip = useClipEnd(config, ends.hovered, panelOpen, inspected);

  const screen = { width, height: Math.max(1, height) };
  const {
    dragVisual,
    dragging,
    dragCandidate,
    suppressDragClick,
    considerDrag,
  } = useHUDDrag({
    snapshot,
    sourceConfig,
    notchFrame,
    screen,
    scene,
    onDragStart: onDragStart
      ? (args: HUDDragStartArgs) => {
          chat.dismiss();
          endHold();
          return onDragStart(args);
        }
      : undefined,
    dragPreview,
    dragEndSequence,
    open: panelOpen,
    forceOpen,
    leave,
    collapse,
    setPointerInside,
    setPinned,
    setHovered,
    suppressHover,
  });

  useEffect(() => {
    if (panelOpen)
      onBotLooked?.(config.separatesAgents && hovered ? [hovered] : null);
  }, [panelOpen, hovered, config.separatesAgents]);

  const glowColors = useGlowColors(vendors, snapshot);
  const metrics = useStripMetrics(
    config,
    vendors,
    snapshot.settings.quotaDisplay,
  );
  const {
    requests,
    news,
    request,
    event,
    glowFlash,
    inUsagePanel,
    endCounts,
    replyPopup,
  } = useSceneAlerts({
    snapshot,
    config,
    vendors,
    held: pointerInside || typing,
    silenced: glowHidden || Boolean(snapshot.status?.paused),
    underPointer,
    open: panelOpen,
    fullUsagePanel:
      !selection &&
      (config.mode === "notch" ||
        !config.separatesAgents ||
        pinned ||
        !hovered),
    ends: { ...ends, clipOpen: clip.viewing },
  });
  // A reply opens the visible surface for its lifetime without altering the
  // hover state or taking keyboard focus from the active application.
  const open = panelOpen || (replyPopup && !dragVisual && !dragPreview);
  const endView = clip.viewing ? "clip" : news.ends.view;
  const counts = { ...endCounts, clip: clip.shown ? 1 : 0 };

  const layout = useHUDLayout({
    config,
    snapshot,
    vendors,
    metrics,
    screen,
    notchFrame,
    contentHeight,
    systemLight,
    open,
    chatOpen: Boolean(selection),
    chatWidth: chat.preferredWidth,
    hasSessionPanel: Boolean(panelServices?.chat && config.sessionList),
    pinned: pinned || locked,
    dragging,
    nativeGlass,
    reduceMotion: reduceMotion || chat.resizing || Boolean(active),
    hovered,
    request,
    event,
    inUsagePanel,
    requestsCount: requests.length,
    ends: { view: endView, counts },
  });

  const {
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
    marginStyle,
    measurementWidth,
  } = layout;
  const rest = useRest({
    config,
    strip,
    edge,
    screen,
    metrics,
    vendors,
    light,
    reduceMotion: reduceMotion || nativeGlass,
    glow: { hidden: glowHidden, colors: glowColors, alert: glowFlash },
    gate: {
      open: open || pinned || state.phase !== "collapsed",
      pointerInside,
      cardVisible,
      alert:
        Boolean(request || event || requests.length) ||
        vendors.some((vendor) => vendor.waiting > 0),
      ends: { presenting: Boolean(endView) || ends.flights.length > 0, counts },
      dragging: Boolean(dragVisual || dragPreview),
      guide: Boolean(guide),
      typing,
    },
  });
  const { glass, dock, fill, outline, shadow } = useHUDGlass(
    layGlass,
    config,
    layout,
    screen,
    Boolean(dragVisual || dragPreview || dragging || chat.resizing || active),
  );
  const { heldFrame, trackPointer } = useHeldFrame({
    cardVisible,
    pointerInside,
    dragging: dragging || chat.resizing,
    frame,
    strip,
    nativePointer,
    scene,
  });

  const {
    vendorUnderPointer,
    followMark,
    entered,
    domExited,
    pin,
    openAtTop,
    handoff,
    configurePanel,
    showPanelStats,
    dismissNews,
  } = useHUDInteraction({
    config,
    edge,
    strip,
    metrics,
    vendors,
    width,
    height,
    scene,
    open: panelOpen,
    hoverPhase: state.phase,
    hovered,
    pointerInside,
    dragVisual,
    dragPreview,
    dragCandidate,
    suppressDragClick,
    suppressHover,
    hoverInside: hover.inside,
    enter,
    leave,
    forceOpen,
    collapse,
    setHovered,
    setPinned,
    setPointerInside,
    request,
    event,
    replyPopup,
    dismissNews: news.dismiss,
    inUsagePanel,
    typing,
    nativePointer,
    onConfigure,
    onStats,
    onEscape: () => {
      chat.dismiss();
      endHold();
    },
    onHandoff: chat.dismiss,
    ends: { showing: Boolean(endView), hovered: ends.hovered },
  });

  const { openSettings, listedSessions, footer } = usePanelHandoffs({
    endHold,
    handoff,
    openSettingsPage: panelServices?.openSettingsPage,
    onStats,
    configurePanel,
    showPanelStats,
    onUpdate,
  });
  const { panelBody, measured } = useScenePanel({
    snapshot,
    workHeight: Math.max(100, screen.height - 80),
    config,
    clip,
    light,
    handoff,
    requests,
    request,
    event,
    news: { ...news, dismiss: dismissNews },
    decide: onRequestDecision,
    openSettings,
    onStats: showPanelStats,
    inUsagePanel,
    open,
    phase: state.phase,
    chatOpen: Boolean(selection),
    pointerInside,
    focusedVendor,
    footer,
    update,
    delivery,
    services: panelServices,
    listed: listedSessions,
  });
  const chromeHeight =
    surfacePadding.top + surfacePadding.bottom + 2 * layout.border;
  const usageWidth = measurementWidth - bodyPadding.left - bodyPadding.right;
  const panelHeight = Math.max(40, frame.height - chromeHeight);
  return (
    <HUDGroundProvider look={config} light={light} change={onChangeLook}>
      <ListedSessionsContext.Provider value={listedSessions}>
        <section
          ref={scene}
          className={`hud-scene ${className}`}
          data-mode={config.mode}
          data-edge={edge}
          data-hover={state.phase}
          data-acrylic={glass || undefined}
          data-open={open}
          data-pinned={pinned || locked}
          data-locked={locked || undefined}
          data-chat-resizing={chat.resizing || Boolean(active) || undefined}
          data-palette={paletteFor(config, light)}
          data-motion={reduceMotion ? "off" : "on"}
          data-appearance={light ? "light" : "dark"}
          aria-label={`Agent HUD ${config.mode === "notch" ? "Classic" : "Simple"} preview`}
          style={sceneStyle(
            config,
            screen.height,
            frame.height - contentHeight,
            light,
            dragVisual,
          )}
          {...typingHandlers}
          onPointerMoveCapture={trackPointer}
          onPointerLeave={domExited}
        >
          <MeasuringCopy
            measured={measured}
            body={panelBody}
            width={measurementWidth}
            padding={bodyPadding}
            onHeight={setContentHeight}
          />
          <SceneBackdrop>{renderBackdrop}</SceneBackdrop>
          {config.mode === "notch" && config.glowEnabled && !glowHidden && (
            <NotchGlow
              geometry={notchGeometry}
              config={config}
              vendors={vendors}
              colors={glowColors}
              reduceMotion={reduceMotion}
              alert={glowFlash}
            />
          )}
          <HoverFloor
            frame={cardVisible && pointerInside && !dragging ? heldFrame : null}
            native={Boolean(nativePointer)}
            entered={entered}
            domExited={domExited}
          />
          <HUDExpandedSurface
            config={config}
            edge={edge}
            cardVisible={cardVisible}
            detached={detached}
            peek={peek}
            simplePeek={simplePeek}
            nativeGlass={nativeGlass}
            open={open}
            reduceMotion={reduceMotion || chat.resizing || Boolean(active)}
            dragging={dragging}
            {...{ frame, strip, screen }}
            flared={flared}
            surfaceFlare={surfaceFlare}
            metricsRadius={metrics.radius}
            targetSize={targetSize}
            notchGeometry={notchGeometry}
            light={light}
            {...{ fill, outline, shadow }}
            nativePointer={nativePointer}
            entered={entered}
            domExited={domExited}
            focusedVendor={focusedVendor}
            scale={scale}
            peekTuck={peekTuck}
            pin={pin}
            request={request}
            event={event}
            requests={requests}
            snapshot={snapshot}
            forceOpen={forceOpen}
            dismissNews={news.dismiss}
            showPanelStats={showPanelStats}
            surfacePadding={surfacePadding}
            inUsagePanel={inUsagePanel}
            chatOpen={Boolean(selection)}
            chatResize={chatLayout && { layout: chatLayout, ...chat.resize }}
          >
            {layout.workbench ? (
              <InlineChatColumns
                selection={selection}
                handoff={snapshot.mode === "live" ? handoff : undefined}
                light={light}
                before={chatLayout?.before ?? edge === "right"}
                scrollbarOpacity={config.chatScrollbarOpacity}
                width={layout.paneWidth}
                height={panelHeight}
                usageWidth={usageWidth}
                overviewRange={chatLayout?.overviewRange}
                usage={(height) => panelBody(snapshot, height)}
              />
            ) : (
              panelBody(snapshot, panelHeight + 2)
            )}
          </HUDExpandedSurface>
          <RestingStrip
            strip={strip}
            grab={grab}
            draggable={Boolean(onDragStart)}
            dragVisual={dragVisual}
            considerDrag={considerDrag}
            suppressDragClick={suppressDragClick}
            nativePointer={nativePointer}
            followMark={followMark}
            entered={entered}
            domExited={domExited}
            openAtTop={openAtTop}
            vendorUnderPointer={vendorUnderPointer}
            hovered={hovered}
            pin={pin}
            rest={rest}
          >
            <HUDMarkStrip
              id={id}
              config={config}
              edge={edge}
              strip={strip}
              metrics={metrics}
              vendors={vendors}
              cardVisible={cardVisible}
              light={light}
              fill={dock.fill}
              outline={dock.outline}
              marginStyle={marginStyle}
              dragVisual={dragVisual}
              hovered={hovered}
              pointerInside={pointerInside}
              open={open}
              sender={sender}
              focusedVendor={focusedVendor}
              botDirections={botDirections}
              dockMemory={dockMemory}
              nativePointer={nativePointer}
              reduceMotion={reduceMotion}
              setHovered={setHovered}
              forceOpen={forceOpen}
              pin={pin}
              rest={rest}
            />
          </RestingStrip>
          <DockEnds
            ends={ends}
            geometry={endRects}
            counts={counts}
            fade={news.ends.fade}
            clip={clip}
            config={config}
            edge={edge}
            strip={strip}
            frame={frame}
            cardVisible={cardVisible}
            showing={Boolean(endView)}
            dragging={dragging}
            light={light}
            fill={dock.fill}
            outline={dock.outline}
            reduceMotion={reduceMotion}
            nativePointer={nativePointer}
            scene={scene}
            collapsed={state.phase === "collapsed"}
            pointerInside={pointerInside}
            entered={entered}
            domExited={domExited}
            forceOpen={forceOpen}
          />
          <FlightLayer
            flights={config.hidesFlights ? undefined : flights}
            mode={config.mode}
            edge={edge}
            strip={strip}
            clipEnd={endRects.clip}
            scene={scene}
            botLogos={config.botLogos}
            reduceMotion={reduceMotion}
            light={light}
          />
          <GuideDock
            guide={guide}
            open={open}
            hidden={Boolean(dragVisual) || cardVisible}
            edge={edge}
            strip={strip}
            screen={screen}
            light={light}
            reduceMotion={reduceMotion}
          />
          <HUDInstructions id={`hud-instructions-${id}`} />
        </section>
      </ListedSessionsContext.Provider>
    </HUDGroundProvider>
  );
}

export default HUDScene;
