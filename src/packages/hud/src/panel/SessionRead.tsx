import { useState, useEffect, useMemo } from "react";
import {
  CircleCheck,
  CircleAlert,
  CircleHelp,
  PauseCircle,
  Clock3,
  Mail,
  MailOpen,
} from "lucide-react";
import type { Session, SessionsResponse, Snapshot } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { projectKey } from "../project-path";
import { usePanelServices } from "../PanelContext";
import { showReadSyncFailure } from "./ProjectRead";
import { willMarkRead } from "./desktop-reads";
import { replyHistory, reviewUnread, useReceipts } from "./reply-history";
import { sessionKey, type SessionPin } from "./session-pins";
import { ReadMenu, contextTrigger, type ReadTarget } from "./ContextMenu";
import "./session-read.css";

export function SessionStatus({
  status,
  session,
  unread,
}: {
  status: string;
  session: Session;
  unread: boolean;
}) {
  const t = useT();
  const outcome =
    session.state === "idle" ? session.liveFacts?.outcome : undefined;
  const Icon =
    session.state === "waiting"
      ? Clock3
      : session.state === "unverified"
        ? CircleHelp
        : outcome === "completed"
          ? CircleCheck
          : outcome === "failed"
            ? CircleAlert
            : outcome === "interrupted"
              ? PauseCircle
              : null;
  const state = (
    <span className="hud-session-state" data-glyph={Icon ? true : undefined}>
      {Icon && <Icon aria-hidden size={12} strokeWidth={1.8} />}
      {status}
    </span>
  );
  if (!unread) return <span className="hud-session-status">{state}</span>;
  return (
    <span className="hud-session-status">
      {state}
      <span className="hud-unread-label">
        <span className="hud-unread-dot" aria-hidden />
        {t("Unread")}
      </span>
    </span>
  );
}

type Counts = { running: number; unread: number };

export function projectActivityIndex(
  activity?: SessionsResponse["projectActivity"],
) {
  const index = new Map<string, Counts>();
  for (const [project, counts] of Object.entries(activity ?? {})) {
    const key = projectKey(project);
    const current = index.get(key) ?? { running: 0, unread: 0 };
    current.running += counts.running;
    current.unread += counts.unread;
    index.set(key, current);
  }
  return index;
}

export function ProjectActivity({ counts }: { counts?: Counts }) {
  const t = useT();
  const { running, unread } = counts ?? { running: 0, unread: 0 };
  if (!running && !unread) return null;
  return (
    <span className="hud-project-activity">
      {running > 0 && (
        <span
          data-activity="running"
          title={t("Running") + " · " + running}
          aria-label={t("Running") + " " + running}
        >
          <span>{t("Running")}</span>
          {running}
        </span>
      )}
      {unread > 0 && (
        <span
          data-activity="unread"
          title={t("Unread") + " · " + unread}
          aria-label={t("Unread") + " " + unread}
        >
          <span>{t("Unread")}</span>
          {unread}
        </span>
      )}
    </span>
  );
}

export function useSessionRead(
  enabled: boolean,
  view: string,
  snapshot: Snapshot,
) {
  const t = useT();
  const services = usePanelServices();
  const writer =
    enabled && !services?.pictureProjectKey
      ? services?.chat?.setCodexReadState
      : undefined;
  const manual = useMemo(
    () =>
      replyHistory.manualActions(snapshot, writer, () =>
        showReadSyncFailure(!!snapshot.codexDesktopIds),
      ),
    [snapshot.mode, snapshot.sessions, snapshot.codexDesktopIds, writer],
  );
  const receipts = useReceipts();
  const index = useMemo(
    () => new Map(receipts.map((r) => [sessionKey(r), r])),
    [receipts],
  );
  const [open, setOpen] = useState<ReadTarget | null>(null);
  useEffect(() => setOpen(null), [enabled, view, snapshot.mode, writer]);
  const unread = (s: SessionPin) =>
    enabled && index.get(sessionKey(s))?.seen === false;
  function markRead(s: SessionPin) {
    if (enabled && !services?.pictureProjectKey)
      void reviewUnread(manual, s, index.get(sessionKey(s)));
  }
  function rowProps(s: SessionPin) {
    if (!enabled) return {};
    return {
      "data-unread": unread(s) || undefined,
      ...contextTrigger((anchor) =>
        setOpen({
          ...anchor,
          mark: manual(s, index.get(sessionKey(s))),
          receipt: index.get(sessionKey(s)),
        }),
      ),
    };
  }
  const menu = enabled && open && (
    <ReadMenu menu={open} close={() => setOpen(null)} />
  );
  function toggle(s: SessionPin, title: string) {
    const receipt = index.get(sessionKey(s));
    const markRead = willMarkRead(receipt);
    const pending = receipt?.pendingRead !== undefined;
    const action = markRead ? t("Mark as read") : t("Mark as unread");
    const label = pending
      ? t("Waiting for Codex to refresh") + " · " + action
      : action;
    const Icon = pending ? Clock3 : markRead ? Mail : MailOpen;
    return (
      <button
        type="button"
        className="hud-read-toggle"
        title={label}
        aria-label={label + " · " + title}
        onClick={manual(s, receipt)}
      >
        <Icon size={14} aria-hidden />
      </button>
    );
  }
  return { unread, markRead, rowProps, menu, toggle, manual };
}
