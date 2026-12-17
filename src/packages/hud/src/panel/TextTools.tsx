import { useEffect, useRef, useState } from "react";
import { QuickAppearance } from "./QuickAppearance";
import { useLookControls } from "../ground";
import { Minus, Plus, Palette } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { useScale, changeScale } from "./useTextZoom";
import { lower, upper, type TextArea } from "./text-scale";
import "./text-tools.css";

export function TextTools() {
  const t = useT(),
    size = useScale();
  const [open, setOpen] = useState(false),
    [note, setNote] = useState<TextArea>();
  const controls = useLookControls();
  const names = controls
    ? [t("Text size"), t("Appearance"), t("Transparency")].join(" · ")
    : t("Text size");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (box.current?.closest("[data-hud-measurement]")) return;
    let end: ReturnType<typeof setTimeout>;
    const notify = (event: Event) => {
      setNote((event as CustomEvent<TextArea>).detail);
      clearTimeout(end);
      end = setTimeout(() => setNote(undefined), 1250);
    };
    window.addEventListener("agenthud-text-size", notify);
    return () => {
      clearTimeout(end);
      window.removeEventListener("agenthud-text-size", notify);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (
        !(event.target instanceof Node) ||
        !box.current?.contains(event.target)
      )
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  const label = {
    overview: t("Overview text"),
    chat: t("Chat text"),
    both: t("Both panes"),
  };
  const value = (area: TextArea) =>
    area === "both"
      ? size.chat === size.overview
        ? size.chat + "%"
        : size.overview + " / " + size.chat + "%"
      : size[area] + "%";
  return (
    <div className="hud-text-tools" ref={box}>
      <button
        type="button"
        ref={trigger}
        className="hud-text-trigger"
        data-scale-area="both"
        aria-expanded={open}
        aria-label={names}
        title={names + " · Ctrl + / − / 0"}
        onClick={() => setOpen(!open)}
      >
        Aa{controls && <Palette size={13} strokeWidth={1.8} aria-hidden />}
      </button>
      {open ? (
        <div className="hud-text-menu" role="group" aria-label={names}>
          <div className="hud-text-tip">
            <strong>{t("Text size")}</strong>
            <span>Ctrl + / − / 0</span>
          </div>
          {(["both", "overview", "chat"] as const).map((area) => {
            const limits =
              area === "both" ? [size.overview, size.chat] : [size[area]];
            const action = (name: string) => label[area] + " · " + name;
            return (
              <div className="hud-text-line" key={area} data-scale-area={area}>
                <span>{label[area]}</span>
                <button
                  type="button"
                  disabled={limits.every((n) => n === lower)}
                  title={action(t("Smaller text"))}
                  aria-label={action(t("Smaller text"))}
                  onClick={() => changeScale(area, -1)}
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className="hud-text-percent"
                  aria-label={action(t("Reset"))}
                  title={action(t("Reset")) + " · 100%"}
                  onClick={() => changeScale(area, 0)}
                >
                  {value(area)}
                </button>
                <button
                  type="button"
                  disabled={limits.every((n) => n === upper)}
                  title={action(t("Larger text"))}
                  aria-label={action(t("Larger text"))}
                  onClick={() => changeScale(area, 1)}
                >
                  <Plus size={14} />
                </button>
              </div>
            );
          })}
          {controls && <QuickAppearance {...controls} />}
        </div>
      ) : (
        note && (
          <output className="hud-text-note">
            {label[note]} · {value(note)}
          </output>
        )
      )}
    </div>
  );
}
