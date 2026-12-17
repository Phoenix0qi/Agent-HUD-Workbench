import { sessionStatus } from "@agent-hud/ui/lib/session-status";
import type { InspectSessionRow, Session } from "@agent-hud/protocol";
import { toggleLocalPin } from "@agent-hud/hud/session-pins";
import { sessionProjectTitle } from "@agent-hud/hud/project-path";
import { useT } from "@agent-hud/ui/format-context";
import { WatchButton } from "./WorkspaceWatch";
import { useReadRows } from "./SessionRead";
import type { WatchList } from "./workspace-watch";
import { FolderUp } from "lucide-react";

export function WorkspaceSession({
  session,
  client,
  recipient,
  verified,
  demos,
  project,
  pinned,
  watch,
  selected,
  onSelect,
  onRecords,
}: {
  session: Session;
  client: string;
  recipient?: InspectSessionRow;
  verified: boolean;
  demos: boolean;
  project: string;
  pinned: boolean;
  watch: WatchList;
  selected: boolean;
  onSelect: (session: Session) => void;
  onRecords: (session: Session) => void;
}) {
  const t = useT();
  const read = useReadRows()(session, () => onSelect(session));
  const title = session.title || t("(untitled session)");
  const status = demos
    ? t("Demo")
    : !verified
      ? t("Unverified")
      : !recipient || recipient.reachable === false
        ? t("Read only")
        : recipient.reachable === true
          ? t("Can receive replies")
          : t("Checked on send");
  const observed = session.liveFacts?.lastEventAt || session.updatedAt;
  const when = observed ? new Date(observed) : null;
  const valid = when && Number.isFinite(when.getTime());
  const location = session.projectless
    ? t("Unassigned")
    : session.desktopProject?.projectLabel ||
      session.projectLabel ||
      session.project ||
      session.cwd;
  const state = sessionStatus(session, t);
  const row = (
    <button
      type="button"
      className="workspace-row"
      aria-current={selected || undefined}
      {...read.props}
      onDoubleClick={() => onRecords(session)}
    >
      <strong title={title}>{title}</strong>
      <small>
        {client}
        {status && (
          <span
            data-available={recipient?.reachable === true}
            title={recipient?.reason || status}
          >
            {status}
          </span>
        )}
      </small>
      <small className="workspace-status">
        {read.badge}
        <span
          data-session-state={session.state}
          data-outcome={
            session.state === "idle" ? session.liveFacts?.outcome : undefined
          }
        >
          {state}
        </span>
        {valid && (
          <time dateTime={observed} title={when.toLocaleString()}>
            {when.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}{" "}
            ·{" "}
            {when.toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        )}
      </small>
      {!project && location && (
        <small
          className="workspace-path"
          title={sessionProjectTitle(session, t("Unassigned"))}
        >
          {location}
        </small>
      )}
    </button>
  );
  if (demos) return row;
  const label = pinned ? t("Unpin within project") : t("Pin within project");
  return (
    <div className="workspace-project-item" data-local={Boolean(project)}>
      {row}
      <WatchButton watch={watch} session={session} compact />
      {project && (
        <button
          type="button"
          className="workspace-local-pin"
          aria-pressed={pinned}
          aria-label={label + " · " + title}
          title={label}
          onClick={() => toggleLocalPin(session)}
        >
          <FolderUp size={15} aria-hidden />
        </button>
      )}
    </div>
  );
}
