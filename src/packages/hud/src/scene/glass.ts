import { transparency as clampTransparency } from "../palette.ts";
import type { HUDMode } from "../model.ts";
import type { HUDRect } from "../geometry.ts";
import { HUD_METRICS } from "../hud-metrics.ts";

export type GlassPiece = HUDRect & {
  radius: number;
  tint?: [number, number, number, number];
};

/** Use the same tint on a Win11 composition brush and Win10 Acrylic.
 * A clear frosted surface retains a trace of colour to support reading. */
export function glassTint(
  base: string,
  amount: number,
): NonNullable<GlassPiece["tint"]> {
  const [r, g, b] = base.split(",").map(Number);
  return [Math.round(153 - 89 * clampTransparency(amount)), r, g, b];
}
export type LayGlass = (
  pieces: GlassPiece[],
  dark: boolean,
  stillCurrent?: () => boolean,
) => Promise<boolean>;

export interface GlassFrame {
  mode: HUDMode;
  screen: Pick<HUDRect, "width" | "height">;
  frame: HUDRect;
  cardVisible: boolean;
  detached: boolean;
  peek: boolean;
  surfaceFlare: number;
  moving: boolean;
}

// Win10 Accent can paint the entire rectangular HWND outside its GDI region.
// Inscribe it in the rounded card, allowing for DPI rounding and antialiasing.
export function glassInset(radius: number) {
  return Math.ceil(radius * (1 - Math.SQRT1_2)) + 2;
}

/** Give the dock and peeks a single painter. The folded tab is square on
 * its parked edge and round only on its two inner corners. Never resize
 * an old native panel into the small dock. */
export function glassPieces(layout: GlassFrame): GlassPiece[] {
  const { frame, screen, mode, detached, peek, cardVisible, moving } = layout;
  if (moving || !cardVisible || peek) return [];
  const { x, y, width, height } = frame;
  // Validate the original frame first, before making the HWND smaller.
  if (
    ![x, y, width, height, screen.width, screen.height].every(
      Number.isFinite,
    ) ||
    x < -1 ||
    y < -1 ||
    x + width > screen.width + 1 ||
    y + height > screen.height + 1 ||
    (width >= screen.width - 1 && height >= screen.height - 1)
  )
    return [];
  const inset = glassInset(
    detached ? HUD_METRICS.cardRadius : HUD_METRICS.panelRadius,
  );
  const side = inset + (mode === "notch" ? layout.surfaceFlare : 0);
  if (
    !Number.isFinite(side) ||
    side < inset ||
    width <= 2 * side + 1 ||
    height <= 2 * inset + 1
  )
    return [];
  return [
    {
      x: x + side,
      y: y + inset,
      width: width - 2 * side,
      height: height - 2 * inset,
      radius: 0,
    },
  ];
}

/** Serialize hide/show calls. Rapid resize, monitor switches or a late
 * native acknowledgement must never bring back the previous glass. */
export function orderedGlass(send: LayGlass): LayGlass {
  let chain = Promise.resolve(false);
  return (pieces, dark, stillCurrent) => {
    // Layout effects may replace the proposed rectangle immediately after
    // measuring the transcript. Skip stale work before it reaches Windows.
    chain = chain
      .then(() =>
        stillCurrent && !stillCurrent() ? false : send(pieces, dark),
      )
      .catch(() => false);
    return chain;
  };
}

function surfaceColor(light: boolean, alpha: number, base?: string) {
  if (base) return `rgba(${base},${alpha})`;
  return light ? `rgba(246,248,252,${alpha})` : `rgba(17,20,25,${alpha})`;
}

export function dockGround(
  light: boolean,
  transparency: number,
  attached: boolean,
  base?: string,
) {
  const alpha = 1 - clampTransparency(transparency);
  return {
    fill: surfaceColor(light, alpha, base),
    outline:
      attached && !alpha
        ? "transparent"
        : light
          ? `rgba(22,36,56,${0.12 * alpha})`
          : `rgba(241,248,255,${0.12 * alpha})`,
  };
}

export function acrylicGround(
  light: boolean,
  transparency: number,
  base?: string,
) {
  const alpha = 1 - clampTransparency(transparency);
  // Keep the change from clear desktop to native blur under a solid edge.
  // Soften it towards the inside only. No outline spills onto the desktop.
  const spread = glassInset(HUD_METRICS.panelRadius);
  const rim = `inset 0 0 10px ${spread}px var(--hud-reading-rim, ${surfaceColor(light, 1, base)})`;
  return {
    fill: surfaceColor(light, alpha, base),
    outline: light ? "rgba(22,36,56,0.15)" : "rgba(241,248,255,0.16)",
    shadow: light
      ? `inset 0 1px 0 #ffffff80, ${rim}, 0 12px 32px #10182724`
      : `inset 0 1px 0 #ffffff12, ${rim}, 0 14px 36px #02050a38`,
  };
}
