import { useLayoutEffect, useRef, useState } from "react";
import {
  acrylicGround,
  dockGround,
  glassPieces,
  glassTint,
  type GlassFrame,
  type LayGlass,
} from "./glass";
import { paletteFor, readingStyle, palettes, transparency } from "../palette";
import { hudGround } from "./hud-ground";
import type { HUDConfig } from "../model";
import type { useHUDLayout } from "./useHUDLayout";

export function sceneStyle(
  config: HUDConfig,
  height: number,
  spare: number,
  light: boolean,
  dragging: boolean,
) {
  return {
    ...readingStyle(paletteFor(config, light), config.solidTransparency),
    position: "relative",
    "--hud-spare": Math.max(0, spare - 2) + "px",
    height,
    width: "100%",
    overflow: "hidden",
    isolation: "isolate",
    fontFamily:
      '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif',
    color: light ? "var(--ah-ink, #1c1c1e)" : "var(--ah-ink, #f2f2f7)",
    cursor: dragging ? "grabbing" : undefined,
  } as const;
}

/** Each update replaces the whole native clip. Clearing the previous clip
 * before sending the next one would flash a solid frame on every resize. */
export function useHUDGlass(
  send: LayGlass | undefined,
  config: HUDConfig,
  layout: ReturnType<typeof useHUDLayout>,
  screen: GlassFrame["screen"],
  moving: boolean,
) {
  const { light } = layout;
  const dark = !light;
  const lay = config.windowsAcrylic && !config.hidden ? send : undefined;
  // Drag with the same tint, but retire the native window until release.
  // A resize can otherwise allocate a fresh surface on each pointer event.
  const base = palettes[paletteFor(config, light)].base;
  const t = transparency(config.solidTransparency);
  const pieces = lay
    ? glassPieces({ ...layout, mode: config.mode, screen, moving }).map(
        (piece) => ({ ...piece, tint: glassTint(base, t) }),
      )
    : [];
  const key = pieces.length ? JSON.stringify(pieces) : "";
  const [supported, setSupported] = useState(true);
  const current = useRef<LayGlass | null>(null);
  useLayoutEffect(
    () => () => {
      if (current.current) void current.current([], false);
      current.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    if (!lay || !key) {
      if (current.current) void current.current([], dark);
      current.current = null;
      return;
    }
    let live = true;
    current.current = lay;
    void lay(pieces, dark, () => live).then((ok) => {
      if (live) setSupported(ok);
    });
    return () => {
      live = false;
    };
    // key represents the full set of shapes. Snapshot changes and pointer
    // movement that leave them in place must not repaint the backdrop.
  }, [lay, key, dark]);
  const draggingCard = moving && layout.cardVisible && !layout.peek;
  const glass = Boolean(lay && (key || draggingCard) && supported);
  const ground = glass
    ? acrylicGround(light, t, base)
    : hudGround(light, 1 - t, base);
  const dock =
    lay && config.mode === "simple"
      ? dockGround(light, t, glass && !layout.detached, base)
      : ground;
  return { glass, dock, ...ground };
}
