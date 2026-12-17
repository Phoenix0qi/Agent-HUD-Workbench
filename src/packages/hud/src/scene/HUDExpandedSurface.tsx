import { WorkbenchEdges } from "./WorkbenchEdges";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { horizontal, type HUDRect } from "../geometry";
import { HUD_METRICS } from "../model";
import { panelDuration } from "../hud-metrics";
import type { useNotchGeometry } from "./NotchSurface";
import { outsideSimplePanel } from "./simple-panel";
import { surfaceBorder } from "./simple-panel";
import { SurfaceContent, type SurfaceContentProps } from "./SurfaceContent";
import { ChatResizeEdge, type ChatResizeProps } from "./ChatResizeEdge";

export function HUDExpandedSurface({
  config,
  edge,
  cardVisible,
  detached,
  peek,
  simplePeek,
  open,
  reduceMotion,
  dragging,
  frame,
  strip,
  screen,
  flared,
  surfaceFlare,
  metricsRadius,
  targetSize,
  notchGeometry,
  light,
  fill,
  outline,
  shadow,
  nativePointer,
  entered,
  domExited,
  chatResize,
  ...content
}: Omit<SurfaceContentProps, "rowLight"> & {
  cardVisible: boolean;
  detached: boolean;
  simplePeek: boolean;
  dragging: boolean;
  strip: HUDRect;
  screen: { width: number; height: number };
  flared: boolean;
  metricsRadius: number;
  targetSize: { width: number; height: number };
  notchGeometry: ReturnType<typeof useNotchGeometry>;
  fill: string;
  outline: string;
  /** The ground's shadow, fading with its transparency. */
  shadow: string;
  nativePointer?: unknown;
  entered: (optionDown?: boolean) => void;
  domExited: (event?: { relatedTarget?: EventTarget | null }) => void;
  chatResize: ChatResizeProps | null;
}) {
  // A hardware notch's row stays dark whatever the appearance, at rest and
  // while a reminder shows its wings, so it stays one with the camera
  // housing: black. What opens out of the row takes the look itself (Open
  // HUDLook.inNotchRow). A closing panel keeps its own look while it shrinks and the row's takes over once it is
  // back in the row; at once, a light panel would turn into a black block.
  const atNotchRow =
    config.mode === "notch" && config.hasNotch && !open && !peek;
  // A zero-duration animation still applies geometry one paint late.
  // Bind directly in reduced motion, as for the native glass shell.
  const fixed = Boolean(content.nativeGlass) || reduceMotion;
  const reading =
    open &&
    !peek &&
    config.sessionList &&
    (content.chatOpen ||
      !(content.request || (content.event && !content.inUsagePanel)));
  const settle = reduceMotion || fixed ? 0 : panelDuration(config);
  const [rowSettled, setRowSettled] = useState(atNotchRow);
  useEffect(() => {
    if (!atNotchRow) {
      setRowSettled(false);
      return;
    }
    if (settle === 0) {
      setRowSettled(true);
      return;
    }
    const timer = setTimeout(() => setRowSettled(true), settle * 1000);
    return () => clearTimeout(timer);
  }, [atNotchRow, settle]);
  const inNotchRow = atNotchRow && rowSettled;
  const rowLight = inNotchRow ? false : light;
  const transition = {
    duration: dragging ? 0 : settle,
    ease: HUD_METRICS.ease,
  };
  const from = {
    left: flared && horizontal(edge) ? strip.x - 8 : strip.x,
    top: strip.y,
    width: flared && horizontal(edge) ? strip.width + 16 : strip.width,
    height: strip.height,
    opacity: 0,
  };

  // What opens beside a Simple dock is cut where the dock is: it grows from behind the dock, the dock keeps its own
  // ground whatever is open, and over a see-through look the two would darken each other (Open
  // IslandRootView.outsidePanel). The usage panel too: it can be shorter than the dock, which then reaches past it.
  const cut =
    config.mode === "simple"
      ? outsideSimplePanel(strip, edge, metricsRadius)
      : undefined;

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 2,
        pointerEvents: "none",
        clipPath: cut,
      }}
    >
      <AnimatePresence initial={false} custom={dragging}>
        {(config.mode === "notch" || cardVisible) && (
          <motion.div
            key={config.mode === "notch" ? "notch-shell" : "hud-card"}
            data-reading={reading || undefined}
            className={`hud-expanded-surface ${detached ? "hud-detached-card" : ""} ${peek ? "hud-peek" : ""}`}
            initial={
              fixed || config.mode === "notch"
                ? false
                : reduceMotion
                  ? false
                  : detached
                    ? {
                        left: frame.x,
                        top: frame.y,
                        width: frame.width,
                        height: frame.height,
                        scaleX: simplePeek && !horizontal(edge) ? 0.2 : 0.86,
                        scaleY: simplePeek && !horizontal(edge) ? 1 : 0.86,
                        opacity: 0,
                      }
                    : from
            }
            animate={
              fixed || config.mode === "notch"
                ? { opacity: 1 }
                : {
                    left: frame.x,
                    top: frame.y,
                    width: frame.width,
                    height: frame.height,
                    scaleX: 1,
                    scaleY: 1,
                    opacity: 1,
                  }
            }
            variants={{
              gone: (moving: boolean) =>
                moving || fixed
                  ? { opacity: 0, transition: { duration: 0 } }
                  : reduceMotion || detached
                    ? { opacity: 0, scaleX: 0.86, scaleY: 0.86 }
                    : from,
            }}
            exit="gone"
            transition={transition}
            onPointerEnter={(e) => {
              if (!nativePointer) entered(e.altKey);
            }}
            onPointerLeave={domExited}
            style={{
              position: "absolute",
              ...(config.mode === "notch"
                ? {
                    left: notchGeometry.x,
                    top: notchGeometry.y,
                    width: notchGeometry.width,
                    height: notchGeometry.height,
                  }
                : fixed
                  ? {
                      left: frame.x,
                      top: frame.y,
                      width: frame.width,
                      height: frame.height,
                    }
                  : {}),
              zIndex: 2,
              pointerEvents: "auto",
              transformOrigin:
                edge === "top"
                  ? "top center"
                  : edge === "bottom"
                    ? "bottom center"
                    : edge === "left"
                      ? "left center"
                      : "right center",
              overflow: config.mode === "notch" ? "visible" : "hidden",
              borderRadius: detached
                ? Math.min(
                    peek
                      ? simplePeek
                        ? targetSize.height / 2
                        : 14
                      : HUD_METRICS.cardRadius,
                    targetSize.height / 2,
                  )
                : config.mode === "simple"
                  ? HUD_METRICS.panelRadius
                  : 0,
              backgroundColor:
                detached || config.mode === "simple" ? fill : "transparent",
              // The Simple line is the panel growing: no outline of its own.
              border: surfaceBorder(config.mode, detached, simplePeek)
                ? `${surfaceBorder(config.mode, detached, simplePeek)}px solid ${outline}`
                : "none",
              boxShadow: config.mode === "notch" ? undefined : shadow,
            }}
          >
            {config.mode === "notch" && (
              <svg
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  overflow: "visible",
                  pointerEvents: "none",
                  // A layer of its own. Painted into the window's layer, WebKit does not clear the shadow below the
                  // shape when it shrinks, and grey bands stay on screen after the panel closes.
                  willChange: "transform",
                  filter:
                    cardVisible || !config.hasNotch
                      ? "drop-shadow(0 9px 15px #00000022)"
                      : undefined,
                }}
              >
                <motion.path
                  d={notchGeometry.path}
                  fill={inNotchRow ? "#000" : fill}
                  stroke={outline}
                  strokeWidth={0.7}
                />
              </svg>
            )}
            <AnimatePresence initial={false}>
              {cardVisible && (
                <motion.div
                  key="surface-content"
                  initial={false}
                  animate={{ opacity: 1 }}
                  exit={{
                    opacity: 0,
                    transition: { duration: reduceMotion || fixed ? 0 : 0.1 },
                  }}
                  style={{
                    position: "relative",
                    width: "100%",
                    height: "100%",
                    clipPath:
                      config.mode === "notch" ? notchGeometry.clip : undefined,
                  }}
                >
                  <SurfaceContent
                    config={config}
                    edge={edge}
                    frame={frame}
                    peek={peek}
                    open={open}
                    reduceMotion={reduceMotion}
                    surfaceFlare={surfaceFlare}
                    light={light}
                    rowLight={rowLight}
                    {...content}
                  />
                  {reading && (
                    <WorkbenchEdges
                      screen={screen}
                      edge={edge}
                      frame={frame}
                      strip={strip}
                      detached={detached}
                      chat={!!content.chatOpen}
                      inset={config.mode === "notch" ? surfaceFlare : 0}
                    />
                  )}
                  {chatResize && (
                    <ChatResizeEdge
                      {...chatResize}
                      inset={config.mode === "notch" ? surfaceFlare : 0}
                    />
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
