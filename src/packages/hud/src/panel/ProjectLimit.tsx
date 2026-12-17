import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { previewCount, updateProjectView } from "./session-project-preferences";
import "./project-limit.css";

export function ProjectLimit({
  project,
  limit,
}: {
  project: { key: string; label: string };
  limit: number;
}) {
  const t = useT();
  const label = t("Default session count");
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef(false);
  const select = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const valid = draft === null || previewCount(draft) !== undefined;
  const apply = (n?: number) => {
    if (n && Number.isSafeInteger(n) && n > 0 && n !== limit)
      updateProjectView(project.key, { limit: n, extra: 0 });
  };

  // Release the WebView's keyboard lease when the mouse exits the entire panel.
  // Crossing a sibling button or an IME candidate must not commit a partial edit.
  useEffect(() => {
    if (!editing) return;
    const field = input.current;
    const panel = field?.closest<HTMLElement>(".hud-expanded-surface");
    if (!panel || !field) return;
    let composing = false;
    const start = () => {
      composing = true;
    };
    const end = () => {
      composing = false;
    };
    const leave = () => {
      if (document.activeElement === field && !composing) field.blur();
    };
    field.addEventListener("compositionstart", start);
    field.addEventListener("compositionend", end);
    panel.addEventListener("pointerleave", leave);
    return () => {
      field.removeEventListener("compositionstart", start);
      field.removeEventListener("compositionend", end);
      panel.removeEventListener("pointerleave", leave);
    };
  }, [editing]);
  return (
    <div
      className="hud-project-limit"
      title={label}
      role="group"
      aria-label={project.label + " · " + label}
    >
      <span className="hud-limit-label">{t("Default")}</span>
      <button
        type="button"
        className="hud-session-list-action"
        title={t("Show fewer sessions by default")}
        aria-label={project.label + " · " + t("Show fewer sessions by default")}
        disabled={limit <= 1}
        onClick={() => apply(limit - 1)}
      >
        <Minus size={12} />
      </button>
      <label className="hud-project-limit-value">
        <span aria-hidden>{draft ?? limit}</span>
        <input
          type="text"
          ref={input}
          inputMode="numeric"
          role="spinbutton"
          aria-label={project.label + " · " + label}
          aria-valuemin={1}
          aria-valuenow={previewCount(draft ?? "") ?? limit}
          aria-invalid={!valid || undefined}
          title={valid ? label : t("Enter a positive integer")}
          value={draft ?? String(limit)}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onFocus={(e) => {
            cancel.current = false;
            setEditing(true);
            select.current = true;
            e.currentTarget.select();
          }}
          onMouseUp={(e) => {
            // Native activation can focus the field before pointerdown. Stop
            // Chromium from placing the caret over that initial selection.
            if (select.current) e.preventDefault();
          }}
          onClick={(e) => {
            if (select.current) e.currentTarget.select();
            select.current = false;
          }}
          onBlur={() => {
            setEditing(false);
            if (!cancel.current && draft !== null) apply(previewCount(draft));
            setDraft(null);
          }}
          onKeyDown={(e) => {
            select.current = false;
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape" || e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              cancel.current = e.key === "Escape";
              e.currentTarget.blur();
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              const next =
                (previewCount(e.currentTarget.value) ?? limit) +
                (e.key === "ArrowUp" ? 1 : -1);
              setDraft(
                String(Math.max(1, Math.min(next, Number.MAX_SAFE_INTEGER))),
              );
              const field = e.currentTarget;
              requestAnimationFrame(() => {
                if (document.activeElement === field) field.select();
              });
            }
          }}
        />
      </label>
      <button
        type="button"
        className="hud-session-list-action"
        title={t("Show more sessions by default")}
        aria-label={project.label + " · " + t("Show more sessions by default")}
        disabled={limit >= Number.MAX_SAFE_INTEGER}
        onClick={() => apply(limit + 1)}
      >
        <Plus size={12} />
      </button>
    </div>
  );
}
