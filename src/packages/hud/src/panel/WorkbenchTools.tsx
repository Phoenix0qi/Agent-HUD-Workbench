import { LockKeyhole, LockKeyholeOpen, RotateCcw } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { lockPanel, useWorkbench, resetSizes } from "./workbench-layout";
import {
  useSessionListExpanded,
  toggleSessionListExpanded,
} from "./session-list-layout";

export function PanelLock() {
  const { locked } = useWorkbench();
  const t = useT();
  const label = locked ? t("Allow automatic collapse") : t("Keep panel open");
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="hud-panel-lock"
      aria-pressed={locked}
      onClick={() => lockPanel(!locked)}
    >
      {locked ? <LockKeyhole size={15} /> : <LockKeyholeOpen size={15} />}
    </button>
  );
}
export function ResetSplits() {
  const { saved, customWidth } = useWorkbench(),
    expanded = useSessionListExpanded();
  const t = useT();
  if (!Object.keys(saved).length && !expanded && !customWidth) return null;
  return (
    <button
      type="button"
      className="hud-reset-splits"
      aria-label={t("Reset panel dividers")}
      title={t("Reset panel dividers")}
      onClick={() => {
        resetSizes();
        window.dispatchEvent(new Event("agenthud-reset-splits"));
        if (expanded) toggleSessionListExpanded();
      }}
    >
      <RotateCcw size={14} />
    </button>
  );
}
