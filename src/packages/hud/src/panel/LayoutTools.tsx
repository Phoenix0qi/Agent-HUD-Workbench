import { getScale, restoreScale } from "./useTextZoom";
import { useEffect, useState } from "react";
import { Check, Save, Undo2, FileX2, AlertCircle } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { restoreSplits, setPreset, useWorkbench } from "./workbench-layout";
import {
  toggleSessionListExpanded,
  useSessionListExpanded,
} from "./session-list-layout";
import { setSessionFind, useSessionFind } from "./session-find";
import "./layout-tools.css";

export function LayoutTools() {
  const t = useT();
  const { active, saved, customWidth, preset } = useWorkbench();
  const expanded = useSessionListExpanded();
  const { filter, browseAll, pinsCollapsed } = useSessionFind(true);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 2400);
    return () => clearTimeout(timer);
  }, [feedback]);
  const save = () => {
    const success = setPreset({
      version: 1,
      textScale: getScale(),
      sizes: saved,
      chatWidth: customWidth ?? 0,
      expanded,
      filter,
      browseAll,
      pinsCollapsed,
    });
    setFeedback(success ? t("Saved") : t("Save failed"));
  };
  const failed = feedback === t("Save failed");
  const Icon = failed ? AlertCircle : feedback ? Check : Save;
  return (
    <div className="hud-layout-tools">
      <button
        type="button"
        className="hud-save-layout"
        aria-label={t("Save layout")}
        title={t("Use this layout at startup")}
        disabled={!!active}
        onClick={save}
        data-error={failed || undefined}
      >
        <Icon size={14} aria-hidden />
        <span role="status">{feedback || t("Save layout")}</span>
      </button>
      {preset && (
        <>
          <button
            type="button"
            className="hud-restore-layout"
            title={t("Restore saved layout")}
            aria-label={t("Restore saved layout")}
            disabled={!!active}
            onClick={() => {
              restoreSplits(preset);
              if (preset.textScale) restoreScale(preset.textScale);
              if (preset.expanded !== expanded) toggleSessionListExpanded();
              setSessionFind({
                filter: preset.filter,
                browseAll: preset.browseAll,
                pinsCollapsed: preset.pinsCollapsed,
                search: "",
                open: false,
                focus: null,
                folds: { pins: false, collapsed: false, except: new Set() },
              });
              setFeedback(t("Restored"));
            }}
          >
            <Undo2 size={14} aria-hidden />
          </button>
          <button
            type="button"
            className="hud-forget-layout"
            title={t("Remove startup layout")}
            aria-label={t("Remove startup layout")}
            onClick={() =>
              setFeedback(setPreset() ? t("Removed") : t("Save failed"))
            }
          >
            <FileX2 size={14} aria-hidden />
          </button>
        </>
      )}
    </div>
  );
}
