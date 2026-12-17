import { palettes, type Palette } from "@agent-hud/hud/palette";
import { Check } from "lucide-react";
import { Row } from "../SettingsPrimitives";
import type { DisplayProps } from "./controls";
import "./palette-choices.css";

export function PaletteChoices({ config, update, t }: DisplayProps) {
  const labels = {
    midnight: t("Midnight blue"),
    graphite: t("Graphite violet"),
    porcelain: t("Porcelain blue"),
    linen: t("Warm linen"),
  };
  function option<K extends "lightPalette" | "darkPalette">(
    key: K,
    choice: DisplayProps["config"][K] & Palette,
  ) {
    const p = palettes[choice];
    const selected = config[key] === choice;
    return (
      <button
        key={choice}
        type="button"
        aria-pressed={selected}
        data-choice={choice}
        onClick={() => update({ [key]: choice })}
      >
        <span
          className="palette-sample"
          style={{ background: `rgb(${p.base})`, color: p.accent }}
        >
          <i style={{ background: p.accent }} />
          <i style={{ background: p.muted }} />
          <i style={{ background: p.active }} />
        </span>
        {labels[choice]}
        <Check aria-hidden size={13} strokeWidth={2.5} />
      </button>
    );
  }
  return (
    <>
      <Row title={t("Dark palette")}>
        <div
          className="palette-choices"
          role="group"
          aria-label={t("Dark palette")}
        >
          {option("darkPalette", "midnight")}
          {option("darkPalette", "graphite")}
        </div>
      </Row>
      <Row title={t("Light palette")}>
        <div
          className="palette-choices"
          role="group"
          aria-label={t("Light palette")}
        >
          {option("lightPalette", "porcelain")}
          {option("lightPalette", "linen")}
        </div>
      </Row>
    </>
  );
}

// The slider still allows every 5% step, including fully transparent.
export function TransparencyPresets({ config, update, t }: DisplayProps) {
  return (
    <div
      className="transparency-presets"
      role="group"
      aria-label={t("Transparency")}
    >
      <small>
        {t("Text contrast adjusts automatically with transparency.")}
      </small>
      {[0, 0.25, 0.5, 0.75].map((value) => (
        <button
          type="button"
          key={value}
          aria-pressed={Math.abs(config.solidTransparency - value) < 0.001}
          onClick={() => update({ solidTransparency: value })}
        >
          {Math.round(value * 100)}%
        </button>
      ))}
    </div>
  );
}
