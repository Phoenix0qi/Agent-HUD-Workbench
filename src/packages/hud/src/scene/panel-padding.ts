import type { HUDConfig, HUDEdge } from "../model";
import { horizontal } from "../geometry";

export function panelPadding(
  config: HUDConfig,
  edge: HUDEdge,
  metrics: { width: number; height: number },
  detached: boolean,
  light: boolean,
  flared: boolean,
  surfaceFlare: number,
) {
  const carded = config.panelLayout.style?.separators !== false;
  const side = carded ? 10 : 18;
  const end = carded ? 10 : 14;
  const bodyPadding = detached
    ? { top: end, right: side, bottom: end, left: side }
    : config.mode === "notch"
      ? {
          top: 32 + (config.hasNotch && light ? 14 : 0),
          right: side,
          bottom: end,
          left: side,
        }
      : {
          top: edge === "top" ? metrics.height + 12 : end,
          right: edge === "right" ? metrics.width + 12 : side,
          bottom: edge === "bottom" ? metrics.height + 12 : end,
          left: edge === "left" ? metrics.width + 12 : side,
        };
  const surfacePadding = {
    top: bodyPadding.top + (flared && !horizontal(edge) ? surfaceFlare : 0),
    right: bodyPadding.right + (flared && horizontal(edge) ? surfaceFlare : 0),
    bottom:
      bodyPadding.bottom + (flared && !horizontal(edge) ? surfaceFlare : 0),
    left: bodyPadding.left + (flared && horizontal(edge) ? surfaceFlare : 0),
  };
  return { bodyPadding, surfacePadding };
}
