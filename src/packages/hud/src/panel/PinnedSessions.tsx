import type { ReactNode } from "react";
import { foldPins, revealNewPin, useSessionFind } from "./session-find";
import { ChevronDown, ChevronRight, FolderUp, Pin } from "lucide-react";
import type { Session } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import {
  toggleSessionPin,
  toggleLocalPin,
  useLocalPins,
  isSessionPinned,
  useSessionPins,
} from "./session-pins";
import "./pinned-sessions.css";

export type SessionRow = (
  s: Session,
  project?: string,
  projectKey?: string,
) => ReactNode;
type Pins = ReturnType<typeof useSessionPins>;
export function LocalPinButton({
  session,
}: {
  session: Pick<Session, "id" | "source" | "title">;
}) {
  const t = useT();
  const pins = useLocalPins();
  const active = isSessionPinned(session, pins);
  const label = active ? t("Unpin within project") : t("Pin within project");
  return (
    <button
      type="button"
      className="hud-local-pin"
      aria-pressed={active}
      aria-label={label + " · " + session.title}
      title={label}
      onClick={() => toggleLocalPin(session)}
    >
      <FolderUp size={15} aria-hidden />
    </button>
  );
}
export function PinButton({
  session,
  pins,
}: {
  session: Pick<Session, "id" | "source" | "title">;
  pins: Pins;
}) {
  const t = useT();
  const active = isSessionPinned(session, pins);
  const label = active ? t("Unpin session") : t("Pin session");
  return (
    <button
      className="hud-session-pin"
      type="button"
      aria-pressed={active}
      title={label}
      aria-label={label + " · " + session.title}
      onClick={() => {
        if (!active) revealNewPin();
        toggleSessionPin(session);
      }}
    >
      <Pin size={14} fill={active ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}

export function PinnedSessions({
  items,
  pins,
  row,
  filtering,
}: {
  items: { session: Session; project: string; key: string }[];
  pins: Pins;
  row: SessionRow;
  filtering: boolean;
}) {
  const find = useSessionFind(true);
  const located = find.locate;
  const open =
    !(filtering ? find.folds.pins : find.pinsCollapsed) ||
    (!!located &&
      items.some(
        ({ session }) =>
          session.id === located.id && session.source === located.source,
      ));
  const t = useT();
  if (!items.length) return null;
  const sorted = pins.map((p) =>
    items.find((i) => i.session.id === p.id && i.session.source === p.source),
  );
  return (
    <div className="hud-pinned-group" data-collapsed={!open || undefined}>
      <button
        type="button"
        className="hud-pinned-toggle"
        aria-label={t("Global pins") + " · " + items.length}
        title={t("Pinned sessions") + " · " + items.length}
        aria-expanded={open}
        onClick={() => foldPins(filtering, open)}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Pin size={13} aria-hidden />
        {t("Global pins")}
        <span>{items.length}</span>
      </button>
      {open && (
        <div className="hud-pinned-items">
          {sorted.map(
            (item) => item && row(item.session, item.project, item.key),
          )}
        </div>
      )}
    </div>
  );
}
// Scope the jump to this list. The sizing copy can contain the same project.
// Revealing a pin must not open the chat, change read state or affect drafts.
export function GlobalPinLink({
  group,
  count,
  filtering,
}: {
  group: { key: string; label: string };
  count: number;
  filtering: boolean;
}) {
  const t = useT();
  const title =
    t("Show global pins") + " · " + group.label + " (" + count + ")";
  return (
    <button
      type="button"
      className="hud-global-pin-link"
      title={title}
      aria-label={title}
      onClick={(e) => {
        const list = e.currentTarget.closest(".hud-session-rows");
        foldPins(filtering, false);
        requestAnimationFrame(() => {
          if (!list?.isConnected) return;
          const matches = Array.from(
            list.querySelectorAll<HTMLElement>(
              ".hud-pinned-items [data-pin-project]",
            ),
          ).filter((el) => el.dataset.pinProject === group.key);
          matches[0]?.scrollIntoView({ block: "nearest" });
          matches[0]?.querySelector<HTMLElement>(".hud-session-item")?.focus({
            preventScroll: true,
          });
          for (const el of matches)
            el.animate(
              [
                { backgroundColor: "var(--list-current)" },
                { backgroundColor: "transparent" },
              ],
              { duration: 1400, easing: "ease-in" },
            );
        });
      }}
    >
      <Pin size={12} aria-hidden />
      <span>{t("Global pins")}</span>
      {count}
    </button>
  );
}

export function ChatPin({
  session,
}: {
  session: Pick<Session, "source" | "id" | "title">;
}) {
  const pins = useSessionPins();
  return (
    <span className="hud-chat-pin-pair">
      <LocalPinButton session={session} />
      <PinButton session={session} pins={pins} />
    </span>
  );
}
