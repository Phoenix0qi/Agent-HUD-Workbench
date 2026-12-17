import { Check } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { paletteFor, palettes, transparency, type Palette } from "../palette";
import type { useLookControls } from "../ground";
import "./quick-appearance.css";

/** The live surface itself is the transparency preview. Restrict quick
 * changes to this screen, keeping the other appearance's selection. */
export function QuickAppearance({
  look,
  light,
  change,
}: NonNullable<ReturnType<typeof useLookControls>>) {
  const t = useT();
  const active = paletteFor(look, light);
  const amount = Math.round(transparency(look.solidTransparency) * 100);
  function select(name: Palette) {
    if (name === "midnight" || name === "graphite") {
      change({ appearance: "dark", darkPalette: name });
    } else {
      change({ appearance: "light", lightPalette: name });
    }
  }
  const labels: Record<Palette, string> = {
    midnight: t("Midnight blue"),
    graphite: t("Graphite violet"),
    porcelain: t("Porcelain blue"),
    linen: t("Warm linen"),
  };
  return (
    <div
      className="hud-quick-look"
      role="group"
      aria-label={t("HUD appearance")}
    >
      <div className="hud-text-tip">
        <strong>{t("Appearance")}</strong>
        <button
          type="button"
          aria-pressed={look.appearance === "system"}
          onClick={() => change({ appearance: "system" })}
        >
          {t("System")}
        </button>
      </div>
      <div className="hud-quick-swatches">
        {(Object.keys(labels) as Palette[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-label={labels[name]}
            title={labels[name]}
            aria-pressed={name === active}
            data-palette-option={name}
            onClick={() => select(name)}
          >
            <span
              style={{
                background: "rgb(" + palettes[name].base + ")",
                color: palettes[name].accent,
              }}
            >
              {active === name && (
                <Check aria-hidden size={13} strokeWidth={3} />
              )}
            </span>
            {labels[name]}
          </button>
        ))}
      </div>
      <div className="hud-quick-slider">
        <label>
          {t("Transparency")}
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={amount}
            aria-valuetext={amount + "%"}
            onChange={(event) =>
              change({ solidTransparency: Number(event.target.value) / 100 })
            }
          />
        </label>
        <button
          type="button"
          aria-label={t("Reset") + " · " + t("Transparency")}
          title={t("Reset") + " · 0%"}
          onClick={() => change({ solidTransparency: 0 })}
        >
          {amount}%
        </button>
      </div>
    </div>
  );
}
