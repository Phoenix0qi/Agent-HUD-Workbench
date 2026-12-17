export const palettes = {
  midnight: {
    base: "18,24,39",
    card: "26,34,52",
    bar: "#293550",
    ink: "#f2f5ff",
    muted: "#b4c0da",
    faint: "#9aaac8",
    accent: "#accaff",
    active: "#8bbaff",
    wait: "#ffd18b",
    action: "#3266ce",
    sidebar: "#101727",
  },
  graphite: {
    base: "30,28,35",
    card: "40,37,47",
    bar: "#3b3647",
    ink: "#faf6ff",
    muted: "#c7bfd4",
    faint: "#aba2bc",
    accent: "#cdb5ff",
    active: "#a2c8ff",
    wait: "#ffce85",
    action: "#7951bb",
    sidebar: "#1b1920",
  },
  porcelain: {
    base: "237,242,249",
    card: "255,255,255",
    bar: "#e4ebf6",
    ink: "#18253a",
    muted: "#4b607a",
    faint: "#586b85",
    accent: "#2359b4",
    active: "#1655b3",
    wait: "#8e5009",
    action: "#215bbf",
    sidebar: "#e4ebf6",
  },
  linen: {
    base: "245,240,233",
    card: "255,252,247",
    bar: "#eee6dc",
    ink: "#342932",
    muted: "#6c5963",
    faint: "#746169",
    accent: "#8a405e",
    active: "#80456c",
    wait: "#865106",
    action: "#914363",
    sidebar: "#ede5db",
  },
} as const;
export type Palette = keyof typeof palettes;
export interface PaletteChoice {
  darkPalette: "midnight" | "graphite";
  lightPalette: "porcelain" | "linen";
}

export function paletteFor(
  look: Partial<PaletteChoice>,
  light: boolean,
): Palette {
  return light
    ? look.lightPalette === "linen"
      ? "linen"
      : "porcelain"
    : look.darkPalette === "graphite"
      ? "graphite"
      : "midnight";
}

export function transparency(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function paletteStyle(name: Palette) {
  const p = palettes[name];
  return {
    "--ah-base": p.base,
    "--ah-card": p.card,
    "--ah-bar": p.bar,
    "--ah-ink": p.ink,
    "--ah-muted": p.muted,
    "--ah-faint": p.faint,
    "--ah-accent": p.accent,
    "--ah-active": p.active,
    "--ah-wait": p.wait,
    "--ah-error":
      name === "porcelain" || name === "linen" ? "#b4233a" : "#ffa5a9",
    "--ah-action": p.action,
    "--ah-sidebar": p.sidebar,
  };
}

// Windows can put any pixels behind a transparent webview. Compensate in
// sRGB on the HUD itself. No capture, screen polling or theme switching.
function strengthen(hex: string, toward: number, amount: number) {
  const rgb = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16);
    return Math.round(channel + (toward - channel) * amount)
      .toString(16)
      .padStart(2, "0");
  });
  return "#" + rgb.join("");
}

export function readingStyle(name: Palette, value: number) {
  const t = transparency(value);
  const p = paletteStyle(name);
  const light = name === "porcelain" || name === "linen";
  const strength = 1 - (1 - t) ** 2;
  const ink = (color: string, weight: number) =>
    strengthen(color, light ? 0 : 255, strength * weight);
  // Budget for the worst wallpaper behind each text run. The card already
  // absorbs some of it. Uncovered space retains the exact slider opacity.
  const through = t * (1 - 0.58 * (1 - t));
  const limit = 0.062 + 0.188 * t;
  const protection = (exposure: number) =>
    exposure <= limit ? 0 : 1 - limit / exposure;
  const tint = light ? "255,254,252" : "11,14,22";
  const shield = (exposure: number) =>
    "rgba(" + tint + "," + protection(exposure) + ")";
  return {
    ...p,
    "--ah-transparency": t,
    "--ah-strength": strength,
    "--ah-shield": shield(through),
    "--ah-bare-shield": shield(t),
    "--ah-ink": ink(p["--ah-ink"], 0.35),
    "--ah-muted": ink(p["--ah-muted"], 0.5),
    "--ah-faint": ink(p["--ah-faint"], 0.54),
    "--ah-accent": ink(p["--ah-accent"], 0.44),
    "--ah-active": ink(p["--ah-active"], 0.45),
    "--ah-wait": ink(p["--ah-wait"], 0.43),
    "--ah-error": ink(p["--ah-error"], 0.45),
  };
}
