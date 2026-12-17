import type { HoverTiming } from "./hover.ts";

/** A quick hover should render the content immediately, without waiting
 * a second time for the entry animation to reveal the first line. */
export function fastHover(config: HoverTiming) {
  return config.hoverDelayMs <= 25 && config.collapseDelayMs <= 25;
}

export function panelDuration(config: HoverTiming) {
  return fastHover(config) ? 0.12 : HUD_METRICS.duration;
}

/** The HUD's fixed measures: its motion, the notch and card shapes, and the
 * sizes of the dock, its cards and its alerts. */
export const HUD_METRICS = {
  duration: 0.4,
  ease: [0.2, 0.8, 0.2, 1] as [number, number, number, number],
  entryDistance: 5,
  collapsedFlare: 8,
  expandedFlare: 16,
  notchRadius: 12,
  fallbackRadius: 10,
  panelRadius: 26,
  agentPanelMinimum: 440,
  agentPanelInset: 100,
  defaultPanelHeight: 326,
  cardGap: 6,
  cardRadius: 22,
  bubbleWidth: 196,
  bubbleRadius: 14,
  dockHeight: 26,
  dockTextSize: 9,
  edgeMargin: 3,
  alertWidth: 470,
  alertWing: 112,
  alertPadding: 16,
} as const;
