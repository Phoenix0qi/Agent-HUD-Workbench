import { Pin } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { toggleProjectPin } from "./project-pins";
import "./project-pin.css";

export function ProjectPin({
  id,
  label,
  active,
}: {
  id: string;
  label: string;
  active: boolean;
}) {
  const t = useT();
  const action = active ? t("Unpin project") : t("Pin project");
  return (
    <button
      className="hud-project-pin"
      type="button"
      title={action + " · " + label}
      aria-label={action + " · " + label}
      aria-pressed={active}
      onClick={() => toggleProjectPin(id)}
    >
      <Pin size={14} fill={active ? "currentColor" : "none"} aria-hidden />
      <span>{active ? t("Pinned") : t("Pin")}</span>
    </button>
  );
}
