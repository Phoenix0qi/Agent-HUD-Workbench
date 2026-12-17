import { ContextMenu, type MenuAnchor } from "./ContextMenu";
import { CheckCheck, Pin, PinOff, SquarePen } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { toggleProjectPin, useProjectPins } from "./project-pins";

export function ProjectMenu({
  anchor,
  project,
  pending,
  hasUnread,
  onCreate,
  onMark,
  onClose,
}: {
  anchor: MenuAnchor;
  project: { key: string; label: string };
  pending: boolean;
  hasUnread: boolean;
  onCreate: () => void;
  onMark: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const pinned = useProjectPins().includes(project.key);
  const Icon = pinned ? PinOff : Pin;
  return (
    <ContextMenu
      anchor={anchor}
      label={project.label}
      className="hud-project-menu"
      close={onClose}
    >
      <button
        role="menuitem"
        type="button"
        className="hud-menu-create"
        onClick={onCreate}
      >
        <SquarePen size={14} />
        {t("New session in this project")}
      </button>
      <button
        role="menuitem"
        type="button"
        className="hud-menu-read"
        disabled={pending || !hasUnread}
        title={t("Mark all in project as read")}
        onClick={onMark}
      >
        <CheckCheck size={14} />
        {hasUnread
          ? t("Mark all in project as read")
          : t("No unread replies in this project")}
      </button>
      <button
        role="menuitem"
        type="button"
        onClick={() => {
          onClose();
          toggleProjectPin(project.key);
        }}
      >
        <Icon size={14} />
        {pinned ? t("Unpin project") : t("Pin project")}
      </button>
    </ContextMenu>
  );
}
